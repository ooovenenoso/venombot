/**
 * /broadcast command — create / edit / remove / list.
 *
 * Subcommands:
 *   create    → opens a modal to type the message body (the server
 *              and interval come from the slash options).
 *   edit      → opens a select menu of existing broadcasts.
 *   remove    → opens a select menu, then a confirmation button
 *              (re-uses the core confirm-flow customId pattern).
 *   list      → embeds with every broadcast in the guild.
 *
 * Authz: `admin` (not just owner) — admins schedule broadcasts, only
 * owners add/remove admin roles themselves. The kind enum matches
 * the one used by /admin roles.
 */
import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  EmbedBuilder,
} from 'discord.js';
import type { Logger } from 'pino';
import { requireAuthz } from '../../discord/authz.js';
import {
  infoEmbed,
  successEmbed,
} from '../../discord/embed-helpers.js';
import { listServers } from '../../db/repositories/servers.js';
import {
  listBroadcasts,
  deleteBroadcast,
  getBroadcastById,
} from '../../db/repositories/broadcasts.js';
import { postAudit } from '../../discord/audit.js';

export const broadcastCommandData = new SlashCommandBuilder()
  .setName('broadcast')
  .setDescription('Schedule recurring in-game say messages (admin)')
  .addSubcommand((s) =>
    s
      .setName('create')
      .setDescription('Create a new scheduled broadcast')
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Target server identifier (e.g. "example-server")')
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addIntegerOption((o) =>
        o
          .setName('interval_min')
          .setDescription('Minutes between sends (1–1440)')
          .setRequired(true)
          .setMinValue(1)
          .setMaxValue(1440),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('edit')
      .setDescription('Edit an existing broadcast (message + interval)')
      .addStringOption((o) =>
        o
          .setName('broadcast')
          .setDescription('Pick the broadcast to edit')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setDescription('Remove a scheduled broadcast')
      .addStringOption((o) =>
        o
          .setName('broadcast')
          .setDescription('Pick the broadcast to remove')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s.setName('list').setDescription('List every broadcast in this guild'),
  )
  .setDefaultMemberPermissions(0)
  .toJSON();

/** Lower bound + upper bound for interval_min. Mirrored here so the
 *  command handler surfaces a friendly error before opening a modal. */
export const MIN_INTERVAL = 1;
export const MAX_INTERVAL = 1440;

export async function handleBroadcastCommand(
  interaction: ChatInputCommandInteraction,
  log: Logger,
): Promise<void> {
  if (!(await requireAuthz(interaction, 'admin'))) return;

  const sub = interaction.options.getSubcommand();
  const guildId = interaction.guildId!;

  if (sub === 'create') {
    const serverId = interaction.options.getString('server', true);
    const intervalMin = interaction.options.getInteger('interval_min', true);

    // Verify the server is registered in this guild. Surfaces a
    // typo before we open a modal and force the user to fill it
    // out for a server that doesn't exist.
    const servers = listServers(guildId);
    const serverRow = servers.find((s) => s.id === serverId);
    if (!serverRow) {
      await interaction.reply({
        embeds: [
          infoEmbed(
            `No server **${serverId}** registered for this guild. Use \`/server add\` first.`,
          ),
        ],
        ephemeral: true,
      });
      return;
    }

    if (intervalMin < MIN_INTERVAL || intervalMin > MAX_INTERVAL) {
      await interaction.reply({
        embeds: [
          infoEmbed(
            `interval_min must be between ${MIN_INTERVAL} and ${MAX_INTERVAL}.`,
          ),
        ],
        ephemeral: true,
      });
      return;
    }

    // Open a modal asking for the message body. customId encodes
    // the server + interval so the ModalSubmit handler doesn't have
    // to re-parse them from the slash options (which aren't on
    // ModalSubmit).
    const modal = new ModalBuilder()
      .setCustomId(
        `broadcast-create:${guildId}:${interaction.user.id}:${serverId}:${intervalMin}`,
      )
      .setTitle(`Broadcast on ${serverRow.label} every ${intervalMin}m`)
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('message')
            .setLabel('Message')
            .setPlaceholder(
              'e.g. <color=yellow>Reminder</color>: vote at /vote',
            )
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(1000),
        ),
      );
    await interaction.showModal(modal);
    return;
  }

  if (sub === 'edit') {
    const idStr = interaction.options.getString('broadcast', true);
    const id = Number(idStr);
    const row = getBroadcastById(id);
    if (!row || row.guildId !== guildId) {
      await interaction.reply({
        embeds: [infoEmbed(`No broadcast **#${idStr}** in this guild.`)],
        ephemeral: true,
      });
      return;
    }
    // Re-use the same modal shape as create, but the customId
    // encodes the broadcastId and the existing values come from the
    // row. The form handler reads them.
    const modal = new ModalBuilder()
      .setCustomId(
        `broadcast-edit:${guildId}:${interaction.user.id}:${row.id}`,
      )
      .setTitle(`Edit broadcast on ${row.serverId}`)
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('message')
            .setLabel('New message')
            .setValue(row.message.slice(0, 1000))
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(1000),
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('interval_min')
            .setLabel('Interval (minutes, 1–1440)')
            .setValue(String(row.intervalMin))
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(4),
        ),
      );
    await interaction.showModal(modal);
    return;
  }

  if (sub === 'remove') {
    const idStr = interaction.options.getString('broadcast', true);
    const id = Number(idStr);
    const row = getBroadcastById(id);
    if (!row || row.guildId !== guildId) {
      await interaction.reply({
        embeds: [infoEmbed(`No broadcast **#${idStr}** in this guild.`)],
        ephemeral: true,
      });
      return;
    }
    // Render a confirmation embed with two buttons: confirm / cancel.
    // We use the broadcast-pick-prefixed customId so the router
    // dispatches back into this module.
    const embed = new EmbedBuilder()
      .setTitle('🗑️ Remove broadcast?')
      .addFields(
        { name: 'Server', value: row.serverId, inline: true },
        {
          name: 'Interval',
          value: `${row.intervalMin}m`,
          inline: true,
        },
        {
          name: 'Message',
          value: row.message.slice(0, 1024),
          inline: false,
        },
      );
    const row_ = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`broadcast-remove-confirm:${guildId}:${interaction.user.id}:${row.id}`)
        .setPlaceholder('Confirm or cancel')
        .addOptions(
          { label: 'Remove', value: 'remove', description: 'Delete this broadcast' },
          { label: 'Cancel', value: 'cancel', description: 'Keep it as is' },
        ),
    );
    await interaction.reply({
      embeds: [embed],
      components: [row_],
      ephemeral: true,
    });
    return;
  }

  if (sub === 'list') {
    const rows = listBroadcasts(guildId);
    if (rows.length === 0) {
      await interaction.reply({
        embeds: [infoEmbed('No broadcasts scheduled yet. Use `/broadcast create` to add one.')],
        ephemeral: true,
      });
      return;
    }
    const serverById = new Map(listServers(guildId).map((s) => [s.id, s.label]));
    const embed = new EmbedBuilder()
      .setTitle(`📡 Broadcasts (${rows.length})`)
      .setColor(0x3498db);
    for (const r of rows) {
      const label = serverById.get(r.serverId) ?? r.serverId;
      const last = r.lastSentAt
        ? new Date(r.lastSentAt).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
        : 'never';
      embed.addFields({
        name: `#${r.id} · ${label} · every ${r.intervalMin}m · ${r.enabled ? '✅' : '⏸️'} `,
        value: `> ${r.message.slice(0, 200)}\nlast sent: ${last}`,
        inline: false,
      });
    }
    await interaction.reply({ embeds: [embed], ephemeral: true });
    return;
  }

  log.warn({ sub }, 'unknown /broadcast subcommand');
}

/**
 * /timer command — create / edit / remove / list.
 *
 * Subcommands:
 *   create    → opens a modal with the raw RCON command body.
 *   edit      → opens a modal pre-filled with current command +
 *                interval.
 *   remove    → select-menu confirm/cancel.
 *   list      → embeds with every scheduled command in the guild.
 *
 * Authz: `admin`.
 *
 * Difference from `/broadcast`: the payload here is a raw RCON
 * command (the operator writes `say <msg>`, `global.say <msg>`,
 * `server.save`, etc — anything rce understands), and the modal
 * allows multi-line so a scheduled command can span a logical
 * block if the operator wants (rce's own parser is line-oriented,
 * not character-oriented). The scheduler treats the input as
 * opaque — no `say ` prefix is added.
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
  listScheduledCommands,
  getScheduledCommandById,
} from '../../db/repositories/scheduled-commands.js';
import { postAudit } from '../../discord/audit.js';

export const MIN_INTERVAL = 1;
export const MAX_INTERVAL = 1440;

/** Hard cap on the command_text length. Mirrors a TextInput
 *  maxLength — the modal enforces it, this is just defence-in-depth.
 *  Exported so form.ts can re-state the cap in its own validations. */
export const COMMAND_TEXT_MAX = 1000;

export const timerCommandData = new SlashCommandBuilder()
  .setName('timer')
  .setDescription('Schedule recurring RCON commands (admin)')
  .addSubcommand((s) =>
    s
      .setName('create')
      .setDescription('Create a new scheduled RCON command')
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
          .setMaxValue(MAX_INTERVAL),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('edit')
      .setDescription('Edit an existing scheduled command')
      .addStringOption((o) =>
        o
          .setName('timer')
          .setDescription('Pick the timer to edit')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setDescription('Remove a scheduled command')
      .addStringOption((o) =>
        o
          .setName('timer')
          .setDescription('Pick the timer to remove')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s.setName('list').setDescription('List every scheduled command in this guild'),
  )
  .setDefaultMemberPermissions(0)
  .toJSON();

export async function handleTimerCommand(
  interaction: ChatInputCommandInteraction,
  log: Logger,
): Promise<void> {
  if (!(await requireAuthz(interaction, 'admin'))) return;

  const sub = interaction.options.getSubcommand();
  const guildId = interaction.guildId!;

  if (sub === 'create') {
    const serverId = interaction.options.getString('server', true);
    const intervalMin = interaction.options.getInteger('interval_min', true);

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

    const modal = new ModalBuilder()
      .setCustomId(
        `timer-create:${guildId}:${interaction.user.id}:${serverId}:${intervalMin}`,
      )
      .setTitle(`RCON on ${serverRow.label} every ${intervalMin}m`)
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('command_text')
            .setLabel('Command')
            .setPlaceholder(
              'e.g. say <color=yellow>Reminder</color> vote at /vote',
            )
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(COMMAND_TEXT_MAX),
        ),
      );
    await interaction.showModal(modal);
    return;
  }

  if (sub === 'edit') {
    const idStr = interaction.options.getString('timer', true);
    const id = Number(idStr);
    const row = getScheduledCommandById(id);
    if (!row || row.guildId !== guildId) {
      await interaction.reply({
        embeds: [infoEmbed(`No timer **#${idStr}** in this guild.`)],
        ephemeral: true,
      });
      return;
    }
    const modal = new ModalBuilder()
      .setCustomId(
        `timer-edit:${guildId}:${interaction.user.id}:${row.id}`,
      )
      .setTitle(`Edit timer on ${row.serverId}`)
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('command_text')
            .setLabel('New command')
            .setValue(row.commandText.slice(0, COMMAND_TEXT_MAX))
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(COMMAND_TEXT_MAX),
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
    const idStr = interaction.options.getString('timer', true);
    const id = Number(idStr);
    const row = getScheduledCommandById(id);
    if (!row || row.guildId !== guildId) {
      await interaction.reply({
        embeds: [infoEmbed(`No timer **#${idStr}** in this guild.`)],
        ephemeral: true,
      });
      return;
    }
    const embed = new EmbedBuilder()
      .setTitle('🗑️ Remove timer?')
      .addFields(
        { name: 'Server', value: row.serverId, inline: true },
        { name: 'Interval', value: `${row.intervalMin}m`, inline: true },
        {
          name: 'Command',
          value: `\`\`\`${row.commandText.slice(0, 1024)}\`\`\``,
          inline: false,
        },
      );
    const selectRow =
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(
            `timer-remove-confirm:${guildId}:${interaction.user.id}:${row.id}`,
          )
          .setPlaceholder('Confirm or cancel')
          .addOptions(
            {
              label: 'Remove',
              value: 'remove',
              description: 'Delete this timer',
            },
            {
              label: 'Cancel',
              value: 'cancel',
              description: 'Keep it as is',
            },
          ),
      );
    await interaction.reply({
      embeds: [embed],
      components: [selectRow],
      ephemeral: true,
    });
    return;
  }

  if (sub === 'list') {
    const rows = listScheduledCommands(guildId);
    if (rows.length === 0) {
      await interaction.reply({
        embeds: [
          infoEmbed(
            'No scheduled commands yet. Use `/timer create` to add one.',
          ),
        ],
        ephemeral: true,
      });
      return;
    }
    const serverById = new Map(
      listServers(guildId).map((s) => [s.id, s.label]),
    );
    const embed = new EmbedBuilder()
      .setTitle(`⏱️ Scheduled commands (${rows.length})`)
      .setColor(0x9b59b6);
    for (const r of rows) {
      const label = serverById.get(r.serverId) ?? r.serverId;
      const last = r.lastSentAt
        ? new Date(r.lastSentAt).toISOString().replace('T', ' ').slice(0, 19) +
          ' UTC'
        : 'never';
      embed.addFields({
        name: `#${r.id} · ${label} · every ${r.intervalMin}m · ${
          r.enabled ? '✅' : '⏸️'
        } `,
        value: `> \`${r.commandText.slice(0, 200)}\`\nlast sent: ${last}`,
        inline: false,
      });
    }
    await interaction.reply({ embeds: [embed], ephemeral: true });
    return;
  }

  log.warn({ sub }, 'unknown /timer subcommand');
}

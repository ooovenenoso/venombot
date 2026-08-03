/**
 * /server — configuration subcommands only.
 *   add       open modal to add a new server
 *   remove    open modal to remove a server
 *   list      show all servers with control buttons
 *
 * Runtime actions (info, players, save, restart, shutdown, quit) live in /control.
 * Manual reconnect lives in /server reconnect (Turno 5).
 */
import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  ActionRowBuilder,
} from 'discord.js';
import { requireAuthz } from '../discord/authz.js';
import { listServers, getServer } from '../db/repositories/servers.js';
import {
  buildServerAddModal,
} from '../discord/modals/server-add-modal.js';
import {
  buildServerRemoveModal,
} from '../discord/modals/server-remove-modal.js';
import { infoEmbed, errorEmbed, successEmbed } from '../discord/embed-helpers.js';
import { setServerMuted, isServerMuted } from '../db/repositories/servers.js';
import { postAudit } from '../discord/audit.js';
import { rce } from '../rce/bridge.js';
import { getLogger } from '../logger.js';
import {
  buildControlButtons,
  buildControlButtonsDestructive,
} from '../discord/server-control.js';

export const serverCommand = new SlashCommandBuilder()
  .setName('server')
  .setDescription('Manage Rust CE game servers in this guild')
  .addSubcommand((s) =>
    s.setName('add').setDescription('Open a modal to add a new server'),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setDescription('Open a modal to remove a server')
      .addStringOption((o) =>
        o
          .setName('id')
          .setDescription('Server ID to remove')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s.setName('list').setDescription('List all servers in this guild with control buttons'),
  )
  .addSubcommand((s) =>
    s
      .setName('reconnect')
      .setDescription('Force a reconnect — escape hatch when the watcher is stuck')
      .addStringOption((o) =>
        o
          .setName('id')
          .setDescription('Server ID to reconnect')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('mute')
      .setDescription('Mute a server — RCE events will NOT be posted to the receiver')
      .addStringOption((o) =>
        o
          .setName('id')
          .setDescription('Server ID to mute')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('unmute')
      .setDescription('Unmute a server — RCE events resume posting to the receiver')
      .addStringOption((o) =>
        o
          .setName('id')
          .setDescription('Server ID to unmute')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .setDefaultMemberPermissions(0);

export async function handleServerCommand(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const guildId = interaction.guildId!;
  const sub = interaction.options.getSubcommand();

  if (sub === 'add' || sub === 'remove') {
    if (!(await requireAuthz(interaction, 'owner'))) return;
    if (sub === 'add') {
      await interaction.showModal(buildServerAddModal(guildId));
    } else {
      const id = interaction.options.getString('id', true);
      const all = listServers(guildId);
      const target = all.find((s) => s.id === id);
      if (!target) {
        await interaction.reply({
          embeds: [errorEmbed(`Server "${id}" not found.`)],
          ephemeral: true,
        });
        return;
      }
      await interaction.showModal(buildServerRemoveModal(guildId, id, target.label));
    }
    return;
  }

  if (sub === 'list') {
    if (!(await requireAuthz(interaction, 'operator'))) return;
    const all = listServers(guildId);
    if (all.length === 0) {
      await interaction.reply({
        embeds: [
          infoEmbed('No servers registered yet. Use `/server add` to add one.'),
        ],
        ephemeral: true,
      });
      return;
    }
    const rows: ActionRowBuilder<any>[] = [];
    const lines = all.map((s) => {
      const mutedTag = isServerMuted(guildId, s.id) ? ' 🔇' : '';
      return `**${s.label}** (\`${s.id}\`)${mutedTag} — ${s.host}:${s.port}`;
    });
    for (const s of all) {
      rows.push(buildControlButtons(guildId, s.id));
      rows.push(buildControlButtonsDestructive(guildId, s.id));
    }
    await interaction.reply({
      embeds: [
        infoEmbed(
          lines.join('\n'),
          `Servers in this guild (${all.length}) — buttons below. Runtime actions live in /control. 🔇 = muted.`,
        ),
      ],
      components: rows.slice(0, 5), // Discord caps at 5 rows per message
      ephemeral: true,
    });
    return;
  }

  if (sub === 'mute' || sub === 'unmute') {
    if (!(await requireAuthz(interaction, 'operator'))) return;
    const id = interaction.options.getString('id', true);
    const target = getServer(guildId, id);
    if (!target) {
      await interaction.reply({
        embeds: [errorEmbed(`Server "${id}" not found.`)],
        ephemeral: true,
      });
      return;
    }
    const wanted = sub === 'mute';
    const newState = setServerMuted(guildId, id, wanted);
    if (newState === null) {
      // Race: row vanished between the getServer and the UPDATE.
      await interaction.reply({
        embeds: [errorEmbed(`Server "${id}" disappeared mid-action.`)],
        ephemeral: true,
      });
      return;
    }
    await postAudit({
      guildId,
      actorId: interaction.user.id,
      actorTag: interaction.user.tag,
      action: wanted ? 'server.mute' : 'server.unmute',
      target: id,
      details: '',
    }).catch(() => {});
    const label = target.label;
    const embed = newState
      ? successEmbed(
          `🔇 **${label}** (\`${id}\`) is now muted. RCE events will be suppressed at the receiver. Manual /control and /send still work.`,
          'mute',
        )
      : successEmbed(
          `🔊 **${label}** (\`${id}\`) is unmuted. RCE events resume posting to the receiver.`,
          'unmute',
        );
    await interaction.reply({ embeds: [embed], ephemeral: true });
    return;
  }

  if (sub === 'reconnect') {
    if (!(await requireAuthz(interaction, 'operator'))) return;
    const id = interaction.options.getString('id', true);
    const target = getServer(guildId, id);
    if (!target) {
      await interaction.reply({
        embeds: [errorEmbed(`Server "${id}" not found.`)],
        ephemeral: true,
      });
      return;
    }
    // Defer so the user gets an instant "thinking…" then a real result
    // instead of "Unknown interaction" if the disconnect takes a moment.
    await interaction.deferReply({ ephemeral: true });
    const log = getLogger().child({ module: 'server-cmd' });
    try {
      log.info({ guildId, serverId: id, actor: interaction.user.id }, 'manual reconnect requested');
      await rce.disconnect(guildId, id);
      await postAudit({
        guildId,
        actorId: interaction.user.id,
        actorTag: interaction.user.tag,
        action: 'server.reconnect.forced',
        target: id,
        details: 'manual disconnect — watcher will reconnect within 5s',
      }).catch(() => {});
      await interaction.editReply({
        embeds: [
          successEmbed(
            `🔄 Forced disconnect for **${target.label}** (\`${id}\`). The watcher will reconnect within ~5s. Use \`/control info ${id}\` to verify.`,
            'reconnect',
          ),
        ],
      });
    } catch (e: any) {
      log.error({ err: e, serverId: id }, 'manual reconnect threw');
      await interaction.editReply({
        embeds: [
          errorEmbed(
            `Reconnect signal failed for \`${id}\`: ${String(e?.message ?? e)}`,
          ),
        ],
      });
    }
    return;
  }
}

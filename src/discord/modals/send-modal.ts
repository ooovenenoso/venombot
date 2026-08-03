import {
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
} from 'discord.js';
import { infoEmbed } from '../embed-helpers.js';
import { rce } from '../../rce/bridge.js';
import { getLogger } from '../../logger.js';
import { postAudit } from '../audit.js';

export const SEND_PREFIX = 'send';
export const SEND_CUSTOM_ID = (guildId: string, serverId: string) =>
  `${SEND_PREFIX}:${guildId}:${serverId}`;

export function buildSendModal(guildId: string, serverId: string): ModalBuilder {
  const cmd = new TextInputBuilder()
    .setCustomId('command')
    .setLabel(`Command to send to "${serverId}"`)
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(256);
  return new ModalBuilder()
    .setCustomId(SEND_CUSTOM_ID(guildId, serverId))
    .setTitle(`Send RCON command`)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(cmd));
}

export async function handleSendSubmit(interaction: any): Promise<void> {
  const [, guildId, serverId] = interaction.customId.split(':');
  const command = interaction.fields.getTextInputValue('command');
  const log = getLogger().child({ module: 'send-modal', guildId, serverId });

  // Defer BEFORE the I/O. Modals need a reply within 3s; deferReply
  // gives us 15min for the actual RCON round-trip.
  await interaction.deferReply({ ephemeral: true });

  let response: string | undefined;
  let rconError: string | null = null;
  try {
    response = await rce.sendCommand(guildId, serverId, command);
  } catch (e: any) {
    rconError = e?.message ?? String(e);
    log.warn({ err: e, command }, 'sendCommand threw');
  }

  // Audit the send so the trail is complete even for free-form RCON input.
  // `say` (chat broadcast) is intentionally excluded — high frequency, low
  // signal. Any other command is auditable because it's a privileged action.
  if (!command.trim().toLowerCase().startsWith('say ')) {
    await postAudit({
      guildId,
      actorId: interaction.user.id,
      actorTag: interaction.user.tag,
      action: rconError ? 'send.failed' : 'send.ok',
      target: serverId,
      details: command.slice(0, 500),
    }).catch(() => {});
  }

  // NOTE on webhook output: the rce-event handler is the single source of
  // truth for what gets posted to #console-receiver. When RCE processes a
  // command, it emits an event ('message' for say, 'executingCommand' for
  // others) that lands back through bridge.on('message'/'executingCommand')
  // and the event handler posts to the webhook. Posting here as well would
  // double-pose — confirmed empirically with `serverinfo`.
  // So this handler ONLY reports back to the operator who typed the command;
  // #console-receiver gets exactly one entry per real RCE event.
  const body =
    response != null && response !== ''
      ? `> ${String(response).slice(0, 800)}`
      : rconError
        ? `> ⚠️ ${rconError.slice(0, 800)}`
        : '> ✅ RCE acknowledged the command (no body returned).';

  if (rconError) {
    await interaction.editReply({
      embeds: [
        infoEmbed(
          `⚠️ RCE rejected the command.\n\n${body}\n\n` +
            `The send itself was attempted; check #console-receiver for any ` +
            `server-side error event.`,
        ),
      ],
    });
    return;
  }

  await interaction.editReply({
    embeds: [
      infoEmbed(
        `✅ Sent \`${command}\` to \`${serverId}\`.\n\n` +
          `${body}\n\n` +
          `Live echo will appear in #console-receiver.`,
      ),
    ],
  });
}

import {
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
} from 'discord.js';
import {
  deleteServer,
  getServer,
} from '../../db/repositories/servers.js';
import { rce } from '../../rce/bridge.js';
import { watcher } from '../../rce/reconnect.js';
import { errorEmbed, successEmbed } from '../embed-helpers.js';
import { postAudit } from '../audit.js';
import { requireAuthz } from '../authz.js';

export const SERVER_REMOVE_PREFIX = 'server-remove';
export const SERVER_REMOVE_CUSTOM_ID = (guildId: string, serverId: string) =>
  `${SERVER_REMOVE_PREFIX}:${guildId}:${serverId}`;

export function buildServerRemoveModal(
  guildId: string,
  serverId: string,
  label: string,
): ModalBuilder {
  const confirm = new TextInputBuilder()
    .setCustomId('confirm')
    .setLabel(`Type "${serverId}" to confirm removal of "${label}"`)
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(64);
  return new ModalBuilder()
    .setCustomId(SERVER_REMOVE_CUSTOM_ID(guildId, serverId))
    .setTitle('Remove Rust CE server')
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(confirm));
}

export async function handleServerRemoveSubmit(interaction: any): Promise<void> {
  const [, guildId, serverId] = interaction.customId.split(':');
  if (!guildId || !serverId || interaction.guildId !== guildId) {
    await interaction.reply({
      embeds: [errorEmbed('This server removal form does not belong to this Discord guild.')],
      ephemeral: true,
    });
    return;
  }
  if (!(await requireAuthz(interaction, 'owner'))) return;
  const confirm = interaction.fields.getTextInputValue('confirm');
  if (confirm !== serverId) {
    await interaction.reply({
      embeds: [
        errorEmbed(`Confirmation text does not match "${serverId}".`),
      ],
      ephemeral: true,
    });
    return;
  }
  if (!getServer(guildId, serverId)) {
    await interaction.reply({
      embeds: [errorEmbed(`Server "${serverId}" not found.`)],
      ephemeral: true,
    });
    return;
  }
  await rce.disconnect(guildId, serverId);
  watcher.forgetServer(guildId, serverId);
  deleteServer(guildId, serverId);
  await postAudit({
    guildId,
    actorId: interaction.user.id,
    actorTag: interaction.user.tag,
    action: 'server.remove',
    target: serverId,
  });
  await interaction.reply({
    embeds: [successEmbed(`Server **${serverId}** removed.`)],
    ephemeral: true,
  });
}
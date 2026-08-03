import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, type ButtonInteraction } from 'discord.js';
import { deleteServer, getServer } from '../../db/repositories/servers.js';
import { recordAudit } from '../../db/repositories/audit.js';
import { requireVenomSetupAuthority } from '../../discord/authz.js';
import { rce } from '../../rce/bridge.js';
import { ensureVenomControlCenter } from './control-center.js';

export function buildServerRemovalConfirmation(guildId: string, serverId: string, userId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`venom-manage:remove:${guildId}:${serverId}:${userId}`).setLabel('Remove gameserver').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`venom-manage:cancel:${guildId}:${serverId}:${userId}`).setLabel('Keep gameserver').setStyle(ButtonStyle.Secondary),
  );
}

export async function handleVenomManagementButton(interaction: ButtonInteraction): Promise<void> {
  const [, action, guildId, serverId, userId] = interaction.customId.split(':');
  if (!guildId || !serverId || !userId || interaction.guildId !== guildId || interaction.user.id !== userId) {
    await interaction.reply({ content: 'This gameserver action does not belong to you or this guild.', ephemeral: true });
    return;
  }
  if (!(await requireVenomSetupAuthority(interaction))) return;
  if (action === 'cancel') {
    await interaction.update({ content: 'Gameserver removal cancelled.', embeds: [], components: [] });
    return;
  }
  if (action !== 'remove') {
    await interaction.reply({ content: 'Unknown gameserver management action.', ephemeral: true });
    return;
  }
  const server = getServer(guildId, serverId);
  if (!server) {
    await interaction.update({ content: 'This gameserver no longer exists.', embeds: [], components: [] });
    return;
  }
  await interaction.deferUpdate();
  await rce.disconnect(guildId, serverId);
  if (!deleteServer(guildId, serverId)) throw new Error('Gameserver removal did not complete.');
  recordAudit({
    guildId, actorId: interaction.user.id, actorTag: interaction.user.tag,
    action: 'venom.server.remove', target: serverId,
    details: JSON.stringify({ label: server.label, endpoint: `${server.host}:${server.port}` }),
  });
  if (interaction.guild) await ensureVenomControlCenter(interaction.guild).catch(() => undefined);
  await interaction.editReply({
    content: '', components: [],
    embeds: [new EmbedBuilder().setColor(0x22c55e).setTitle('Gameserver removed')
      .setDescription(`**${server.label}** was disconnected and removed. Its encrypted RCON secret and endpoint claim were released. Billing quantity is unchanged; use \`/venom remove-slots\` if you also want fewer slots at renewal.`)],
  });
}

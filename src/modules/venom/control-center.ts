import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, type ButtonInteraction, type Guild, type TextChannel } from 'discord.js';
import { getVenomControlCenter, clearVenomControlCenter, upsertVenomControlCenter } from '../../db/repositories/venom-control.js';
import { ensureBridgeLayout } from '../../discord/auto-config.js';
import { requireVenomSetupAuthority } from '../../discord/authz.js';
import type { VenomBillingService } from '../../saas/billing-service.js';
import {
  buildVenomControlComponents, buildVenomDiagnosticsEmbed, buildVenomServerPagination,
  buildVenomServersEmbed, buildVenomStatusEmbed,
} from './ui.js';

export function parseVenomServerPage(
  customId: string,
  guildId: string,
  userId: string,
): number | null {
  const parts = customId.split(':');
  if (parts[0] !== 'venom-control' || parts[1] !== 'servers-page') return null;
  const page = Number(parts[2]);
  if (!Number.isInteger(page) || page < 0 || parts[3] !== guildId || parts[4] !== userId || parts.length !== 5) return null;
  return page;
}

export async function ensureVenomControlCenter(guild: Guild): Promise<{ channelId: string; messageId: string }> {
  const layout = await ensureBridgeLayout(guild);
  const channel = await guild.channels.fetch(layout.adminHubId).catch(() => null) as TextChannel | null;
  if (!channel?.isTextBased() || !('messages' in channel)) throw new Error('VenomBot admin hub is unavailable.');
  const payload = { embeds: [buildVenomStatusEmbed(guild.id)], components: buildVenomControlComponents() };
  const existing = getVenomControlCenter(guild.id);
  if (existing?.channelId === channel.id) {
    const message = await channel.messages.fetch(existing.messageId).catch(() => null);
    if (message) {
      await message.edit(payload);
      upsertVenomControlCenter(guild.id, channel.id, message.id);
      return { channelId: channel.id, messageId: message.id };
    }
    clearVenomControlCenter(guild.id, 'Stored Control Center message no longer exists.');
  }
  const message = await channel.send(payload);
  upsertVenomControlCenter(guild.id, channel.id, message.id);
  return { channelId: channel.id, messageId: message.id };
}

export async function handleVenomControlButton(
  interaction: ButtonInteraction,
  billing: VenomBillingService | null,
): Promise<void> {
  if (!interaction.guild || !interaction.guildId) {
    await interaction.reply({ content: 'VenomBot controls are available only inside a Discord guild.', ephemeral: true });
    return;
  }
  const parts = interaction.customId.split(':');
  const action = parts[1];
  const serverPage = action === 'servers-page'
    ? parseVenomServerPage(interaction.customId, interaction.guildId, interaction.user.id)
    : null;
  if (action === 'servers-page' && serverPage == null) {
    await interaction.reply({ content: 'This VenomBot server page belongs to another guild or user.', ephemeral: true });
    return;
  }
  if (!(await requireVenomSetupAuthority(interaction))) return;
  try {
    if (action === 'servers-page' && serverPage != null) {
      await interaction.update({
        embeds: [buildVenomServersEmbed(interaction.guildId, serverPage)],
        components: buildVenomServerPagination(interaction.guildId, interaction.user.id, serverPage),
      });
      return;
    }
    if (action === 'refresh') {
      await interaction.update({ embeds: [buildVenomStatusEmbed(interaction.guildId)], components: buildVenomControlComponents() });
      upsertVenomControlCenter(interaction.guildId, interaction.channelId, interaction.message.id);
      return;
    }
    if (action === 'servers') {
      await interaction.reply({
        embeds: [buildVenomServersEmbed(interaction.guildId, 0)],
        components: buildVenomServerPagination(interaction.guildId, interaction.user.id, 0),
        ephemeral: true,
      });
      return;
    }
    if (action === 'diagnostics') {
      await interaction.reply({ embeds: [buildVenomDiagnosticsEmbed(interaction.guild)], ephemeral: true });
      return;
    }
    if (action === 'billing') {
      await interaction.reply({ embeds: [buildVenomStatusEmbed(interaction.guildId)], ephemeral: true });
      return;
    }
    if (action === 'portal') {
      if (!billing) throw new Error('VenomBot Stripe Billing is temporarily unavailable.');
      await interaction.deferReply({ ephemeral: true });
      const url = await billing.createPortal(interaction.guildId);
      await interaction.editReply({
        embeds: [new EmbedBuilder().setColor(0x635bff).setTitle('Stripe customer portal').setDescription('Manage payment methods, invoices and cancellation securely in Stripe.')],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Open billing portal').setURL(url),
        )],
      });
      return;
    }
    await interaction.reply({ content: 'Unknown VenomBot Control Center action.', ephemeral: true });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 1000) : 'Unexpected Control Center error.';
    if (interaction.deferred) await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0xef4444).setTitle('VenomBot action failed').setDescription(message)] });
    else if (!interaction.replied) await interaction.reply({ content: message, ephemeral: true });
  }
}

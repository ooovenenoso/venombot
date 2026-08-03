import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionFlagsBits,
  type Guild,
} from 'discord.js';
import { getDatabase } from '../../db/connection.js';
import { getChannelsRow } from '../../db/repositories/channels.js';
import { getServerLastStatus, listServers, serverHasEncryptedRconPassword } from '../../db/repositories/servers.js';
import {
  countActiveVenomServerSlots, ensurePendingVenomSubscription, getAvailableVenomServerSlots,
  getVenomPlatformConfig, getVenomSubscription, listVenomServerSlots,
} from '../../db/repositories/venom-saas.js';
import { rce } from '../../rce/bridge.js';

function money(cents: number, currency: string): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100);
}

function discordTime(value: string | null, style: 'F' | 'R' = 'F'): string {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? `<t:${Math.floor(ms / 1000)}:${style}>` : 'Not available';
}

export function buildVenomStatusEmbed(guildId: string): EmbedBuilder {
  const subscription = getVenomSubscription(guildId) ?? ensurePendingVenomSubscription(guildId);
  const platform = getVenomPlatformConfig();
  const active = countActiveVenomServerSlots(guildId);
  const available = getAvailableVenomServerSlots(guildId);
  const internal = subscription.membershipStatus === 'internal';
  const embed = new EmbedBuilder()
    .setColor(internal ? 0x8b5cf6 : ['active', 'trialing'].includes(subscription.membershipStatus) ? 0x22c55e : 0xf59e0b)
    .setTitle('VenomBot Control Center')
    .setDescription(internal
      ? 'Platform tenant with unrestricted access. Stripe Billing is not required.'
      : 'One plan. Every feature included. Billing is based on verified gameserver slots.')
    .addFields(
      { name: 'Membership', value: internal ? 'Internal · Unlimited' : subscription.membershipStatus, inline: true },
      { name: 'Stripe', value: internal ? 'Not required' : subscription.stripeStatus ?? 'Not connected', inline: true },
      { name: 'Plan', value: `${money(platform.monthlyPriceCents, platform.currency)} / gameserver / month`, inline: true },
      { name: 'Paid slots', value: internal ? 'Unlimited' : String(subscription.paidQuantity), inline: true },
      { name: 'Active gameservers', value: String(active), inline: true },
      { name: 'Available slots', value: available == null ? 'Unlimited' : String(available), inline: true },
      { name: 'Trial ends', value: internal ? 'Not applicable' : discordTime(subscription.trialEndsAt), inline: true },
      { name: 'Next renewal', value: discordTime(subscription.currentPeriodEnd), inline: true },
      { name: 'Cancellation', value: subscription.cancelAtPeriodEnd ? 'Scheduled at period end' : 'Not scheduled', inline: true },
    )
    .setFooter({ text: 'VenomBot · All Features plan · Refresh for live state' })
    .setTimestamp();
  if (subscription.pendingQuantityEffectiveAt && subscription.desiredQuantity != null) {
    embed.addFields({ name: 'Scheduled slot change', value: `${subscription.desiredQuantity} slots on ${discordTime(subscription.pendingQuantityEffectiveAt)}` });
  }
  if (subscription.platformOverrideStatus) {
    embed.addFields({ name: 'Platform restriction', value: `**${subscription.platformOverrideStatus}** · ${subscription.platformOverrideReason ?? 'No reason provided'}` });
  }
  if (subscription.lastError) embed.addFields({ name: 'Billing sync warning', value: subscription.lastError.slice(0, 500) });
  return embed;
}

function liveIdentifiers(): Set<string> {
  try {
    return new Set((rce.getManager()?.getServers?.() ?? []).map((server: any) => String(server.identifier ?? '')).filter(Boolean));
  } catch {
    return new Set();
  }
}

export function buildVenomServersEmbed(guildId: string, page = 0, pageSize = 10): EmbedBuilder {
  const servers = listServers(guildId);
  const slots = new Map(listVenomServerSlots(guildId).map((slot) => [slot.serverId, slot]));
  const live = liveIdentifiers();
  const pageCount = Math.max(1, Math.ceil(servers.length / pageSize));
  const safePage = Math.max(0, Math.min(page, pageCount - 1));
  const visible = servers.slice(safePage * pageSize, (safePage + 1) * pageSize);
  const lines = visible.map((server) => {
    const slot = slots.get(server.id);
    const connected = live.has(`${guildId}:${server.id}`);
    const last = getServerLastStatus(guildId, server.id);
    return [
      `**${server.label}** \`${server.id}\``,
      `↳ ${connected ? '🟢 RCE connected' : '🔴 RCE disconnected'} · slot: **${slot?.status ?? 'missing'}** · secret: **${serverHasEncryptedRconPassword(guildId, server.id) ? 'encrypted' : 'legacy'}**`,
      `↳ endpoint: \`${server.host}:${server.port}\` · last status: ${last.at ? `<t:${Math.floor(last.at / 1000)}:R>` : 'never'}`,
    ].join('\n');
  });
  return new EmbedBuilder()
    .setColor(servers.every((s) => live.has(`${guildId}:${s.id}`)) ? 0x22c55e : 0xf59e0b)
    .setTitle('VenomBot Gameservers')
    .setDescription(lines.length ? lines.join('\n\n') : 'No gameservers are configured. Use `/venom servers action:Add` to verify one securely.')
    .setFooter({ text: `Page ${safePage + 1}/${pageCount} · ${servers.length} gameserver${servers.length === 1 ? '' : 's'}` })
    .setTimestamp();
}

export function buildVenomServerPagination(
  guildId: string,
  userId: string,
  page: number,
  pageSize = 10,
): ActionRowBuilder<ButtonBuilder>[] {
  const total = listServers(guildId).length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.max(0, Math.min(page, pageCount - 1));
  if (pageCount <= 1) return [];
  return [new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`venom-control:servers-page:${Math.max(0, safePage - 1)}:${guildId}:${userId}`)
      .setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(safePage === 0),
    new ButtonBuilder()
      .setCustomId(`venom-control:servers-page:${Math.min(pageCount - 1, safePage + 1)}:${guildId}:${userId}`)
      .setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(safePage >= pageCount - 1),
  )];
}

export function buildVenomDiagnosticsEmbed(guild: Guild): EmbedBuilder {
  const guildId = guild.id;
  const subscription = getVenomSubscription(guildId) ?? ensurePendingVenomSubscription(guildId);
  const servers = listServers(guildId);
  const live = liveIdentifiers();
  const channels = getChannelsRow(guildId);
  const permissions = guild.members.me?.permissions;
  const permissionState = permissions
    ? [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageWebhooks]
      .every((permission) => permissions.has(permission))
    : false;
  const claimCount = Number((getDatabase().prepare(
    "SELECT COUNT(*) AS n FROM venom_endpoint_claims WHERE guild_id=? AND status='active'",
  ).get(guildId) as any)?.n ?? 0);
  const pendingOnboarding = Number((getDatabase().prepare(
    "SELECT COUNT(*) AS n FROM venom_onboarding_sessions WHERE guild_id=? AND state NOT IN ('completed','expired','cancelled','failed')",
  ).get(guildId) as any)?.n ?? 0);
  const connected = servers.filter((server) => live.has(`${guildId}:${server.id}`)).length;
  const warnings: string[] = [];
  if (!permissionState) warnings.push('Discord provisioning permissions are incomplete.');
  if (!channels) warnings.push('Discord layout is not provisioned.');
  if (claimCount < servers.length && subscription.membershipStatus !== 'internal') warnings.push('One or more gameservers lacks an active verified endpoint claim.');
  if (servers.some((server) => !serverHasEncryptedRconPassword(guildId, server.id))) warnings.push('Legacy plaintext RCON credentials still require Phase 6 migration.');
  if (subscription.lastError) warnings.push(`Billing: ${subscription.lastError.slice(0, 300)}`);
  return new EmbedBuilder()
    .setColor(warnings.length ? 0xf59e0b : 0x22c55e)
    .setTitle('VenomBot Diagnostics')
    .addFields(
      { name: 'Membership', value: subscription.membershipStatus, inline: true },
      { name: 'Stripe sync', value: discordTime(subscription.lastSyncedAt, 'R'), inline: true },
      { name: 'Discord permissions', value: permissionState ? 'Ready' : 'Missing', inline: true },
      { name: 'Layout', value: channels ? 'Persisted' : 'Missing', inline: true },
      { name: 'RCE', value: `${connected}/${servers.length} connected`, inline: true },
      { name: 'Endpoint claims', value: `${claimCount}/${servers.length} active`, inline: true },
      { name: 'Open onboarding', value: String(pendingOnboarding), inline: true },
      { name: 'Entitlement rollout', value: process.env.VENOM_ENTITLEMENT_MODE ?? 'observe', inline: true },
      { name: 'Health', value: warnings.length ? warnings.map((warning) => `• ${warning}`).join('\n').slice(0, 1000) : 'No diagnostics warnings detected.' },
    )
    .setTimestamp();
}

export function buildVenomControlComponents(): ActionRowBuilder<ButtonBuilder>[] {
  return [new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('venom-control:refresh').setLabel('Refresh').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('venom-control:servers').setLabel('Servers').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('venom-control:diagnostics').setLabel('Diagnostics').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('venom-control:billing').setLabel('Billing').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('venom-control:portal').setLabel('Stripe Portal').setStyle(ButtonStyle.Secondary),
  )];
}

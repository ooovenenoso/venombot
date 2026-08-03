import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { requireVenomSetupAuthority } from '../../discord/authz.js';
import type { VenomOnboardingService } from '../../saas/onboarding.js';
import { buildVenomOnboardingServerModal } from './onboarding-modal.js';
import {
  bootstrapInternalVenomTenants, ensurePendingVenomSubscription, getVenomSubscription, listVenomBillingEvents,
  reconcileVenomServerSlots, setVenomPlatformOverride,
} from '../../db/repositories/venom-saas.js';
import { getServer, listServers } from '../../db/repositories/servers.js';
import { recordAudit } from '../../db/repositories/audit.js';
import type { VenomBillingService } from '../../saas/billing-service.js';
import { loadEnv } from '../../env.js';
import { rce } from '../../rce/bridge.js';
import { buildServerRemovalConfirmation } from './management.js';
import { ensureVenomControlCenter } from './control-center.js';
import { buildVenomDiagnosticsEmbed, buildVenomServerPagination, buildVenomServersEmbed, buildVenomStatusEmbed } from './ui.js';

const serverAction = (option: any) => option.setName('action').setDescription('Gameserver action').setRequired(true)
  .addChoices(
    { name: 'List', value: 'list' }, { name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' },
  );
const supportAction = (option: any) => option.setName('action').setDescription('Platform support action').setRequired(true)
  .addChoices(
    { name: 'Tenant info', value: 'info' }, { name: 'Reconcile Stripe', value: 'reconcile' },
    { name: 'Suspend', value: 'suspend' }, { name: 'Reactivate', value: 'reactivate' },
    { name: 'Ban', value: 'ban' }, { name: 'Grant internal', value: 'grant-internal' },
    { name: 'Recover provisioning', value: 'recover' }, { name: 'Leave guild', value: 'leave-guild' },
    { name: 'Billing events', value: 'events' },
  );

export const venomCommandData = new SlashCommandBuilder()
  .setName('venom')
  .setDescription('Manage VenomBot membership, gameservers and billing')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((s) => s.setName('setup').setDescription('Securely verify RCON and start VenomBot onboarding')
    .addIntegerOption((o) => o.setName('slots').setDescription('Gameserver slots for this subscription').setRequired(true).setMinValue(1).setMaxValue(100)))
  .addSubcommand((s) => s.setName('status').setDescription('Show membership and gameserver-slot status'))
  .addSubcommand((s) => s.setName('billing').setDescription('Show the current plan and billing state'))
  .addSubcommand((s) => s.setName('control').setDescription('Publish or repair the persistent VenomBot Control Center'))
  .addSubcommand((s) => s.setName('servers').setDescription('List, add or remove verified gameservers')
    .addStringOption(serverAction)
    .addStringOption((o) => o.setName('server').setDescription('Server ID required for removal').setMaxLength(32)))
  .addSubcommand((s) => s.setName('diagnostics').setDescription('Inspect billing, Discord, RCE and encryption readiness'))
  .addSubcommand((s) => s.setName('checkout').setDescription('Start the all-features monthly subscription')
    .addIntegerOption((o) => o.setName('slots').setDescription('Number of gameserver slots').setRequired(true).setMinValue(1).setMaxValue(100)))
  .addSubcommand((s) => s.setName('portal').setDescription('Open the Stripe customer billing portal'))
  .addSubcommand((s) => s.setName('add-slots').setDescription('Add gameserver slots immediately with proration')
    .addIntegerOption((o) => o.setName('amount').setDescription('Additional slots').setRequired(true).setMinValue(1).setMaxValue(100)))
  .addSubcommand((s) => s.setName('remove-slots').setDescription('Schedule a lower slot quantity for the next renewal')
    .addIntegerOption((o) => o.setName('quantity').setDescription('Total slot quantity after renewal').setRequired(true).setMinValue(1).setMaxValue(100)))
  .addSubcommand((s) => s.setName('cancel').setDescription('Cancel the subscription at the end of the current period'))
  .addSubcommand((s) => s.setName('support').setDescription('Platform-owner tenant support and recovery')
    .addStringOption(supportAction)
    .addStringOption((o) => o.setName('guild').setDescription('Target Discord guild ID').setRequired(true).setMinLength(17).setMaxLength(20))
    .addStringOption((o) => o.setName('reason').setDescription('Audited reason for a restriction').setMaxLength(300)))
  .toJSON();

function requireService(service: VenomBillingService | null): VenomBillingService {
  if (!service) throw new Error('VenomBot Stripe Billing is not ready.');
  return service;
}

function linkRow(label: string, url: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url),
  );
}

async function continueOwnedOnboarding(
  interaction: ChatInputCommandInteraction,
  onboarding: VenomOnboardingService,
  slots: number,
): Promise<void> {
  const guildId = interaction.guildId!;
  const started = onboarding.createOrResume({ guildId, discordUserId: interaction.user.id, requestedQuantity: slots });
  if (started.session.state === 'checkout_pending') {
    const current = getVenomSubscription(guildId);
    if (current?.stripeCheckoutUrl) {
      await interaction.reply({
        embeds: [new EmbedBuilder().setColor(0x635bff).setTitle('Resume VenomBot onboarding')
          .setDescription('RCON is verified and this guild already has an open Stripe Checkout Session.')],
        components: [linkRow('Resume secure checkout', current.stripeCheckoutUrl)], ephemeral: true,
      });
    } else {
      await interaction.reply({ content: 'A verified gameserver is waiting for Stripe to confirm a prorated slot upgrade.', ephemeral: true });
    }
    return;
  }
  if (started.session.state === 'server_verified') {
    await interaction.deferReply({ ephemeral: true });
    const next = await onboarding.continueAfterVerification({ sessionId: started.session.id, guildId, discordUserId: interaction.user.id });
    if (next.mode === 'checkout') {
      await interaction.editReply({
        embeds: [new EmbedBuilder().setColor(0x22c55e).setTitle('RCON already verified')
          .setDescription('Continue to Stripe. Provisioning occurs only after authoritative billing confirmation.')],
        components: [linkRow(next.reused ? 'Resume secure checkout' : 'Continue to secure checkout', next.url)],
      });
    } else {
      await interaction.editReply({ embeds: [buildVenomServersEmbed(guildId).setDescription(next.mode === 'provisioned'
        ? 'The verified gameserver is active.' : 'The verified gameserver is waiting for Stripe to confirm its slot upgrade.')] });
    }
    return;
  }
  await interaction.showModal(buildVenomOnboardingServerModal(guildId, started.session.id));
}

async function handlePlatformSupport(
  interaction: ChatInputCommandInteraction,
  billing: VenomBillingService | null,
  onboarding: VenomOnboardingService | null,
): Promise<void> {
  const env = loadEnv();
  if (!env.VENOM_PLATFORM_OWNER_IDS.includes(interaction.user.id)) {
    await interaction.reply({ content: 'This action is restricted to a configured VenomBot platform owner.', ephemeral: true });
    return;
  }
  const action = interaction.options.getString('action', true);
  const targetGuildId = interaction.options.getString('guild', true);
  const reason = interaction.options.getString('reason');
  if (!/^\d{17,20}$/.test(targetGuildId)) throw new Error('Target guild ID must be a Discord snowflake.');
  const targetGuild = interaction.client.guilds.cache.get(targetGuildId) ?? await interaction.client.guilds.fetch(targetGuildId).catch(() => null);
  if (!targetGuild) throw new Error('VenomBot is not installed in the target guild.');
  const current = getVenomSubscription(targetGuildId);
  if (!current) throw new Error('Target guild does not have a VenomBot membership row.');
  await interaction.deferReply({ ephemeral: true });
  if (action === 'info') {
    recordAudit({ guildId: targetGuildId, actorId: interaction.user.id, actorTag: interaction.user.tag, action: 'venom.support.info', target: targetGuildId });
    await interaction.editReply({ embeds: [buildVenomDiagnosticsEmbed(targetGuild), buildVenomStatusEmbed(targetGuildId)] });
    return;
  }
  if (action === 'events') {
    recordAudit({ guildId: targetGuildId, actorId: interaction.user.id, actorTag: interaction.user.tag, action: 'venom.support.events', target: targetGuildId });
    const events = listVenomBillingEvents(targetGuildId, 10);
    const description = events.length ? events.map((event) =>
      `\`${event.status}\` **${event.eventType}** · attempts ${event.attemptCount} · <t:${Math.floor(Date.parse(event.receivedAt) / 1000)}:R>${event.error ? `\n↳ ${event.error.slice(0, 200)}` : ''}`,
    ).join('\n') : 'No VenomBot billing events are stored for this guild.';
    await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x635bff).setTitle('VenomBot billing events').setDescription(description)] });
    return;
  }
  if (action === 'grant-internal') {
    if (!reason) throw new Error('A reason is required to grant internal access.');
    if (current.stripeSubscriptionId) throw new Error('Cancel and fully close the Stripe subscription before granting internal access.');
    const result = bootstrapInternalVenomTenants([targetGuildId])[0];
    if (!result?.subscriptionCreatedOrUpdated) throw new Error('Internal tenant promotion failed.');
  } else if (action === 'leave-guild') {
    if (!reason) throw new Error('A reason is required before VenomBot leaves a guild.');
    if (!['cancelled', 'banned'].includes(current.membershipStatus)) {
      throw new Error('VenomBot may leave only a cancelled or banned tenant.');
    }
    recordAudit({
      guildId: targetGuildId, actorId: interaction.user.id, actorTag: interaction.user.tag,
      action: 'venom.support.leave-guild', target: targetGuildId, details: JSON.stringify({ reason }),
    });
    await interaction.editReply({ content: `VenomBot is leaving **${targetGuild.name}**. The audited tenant record is retained.` });
    await targetGuild.leave();
    return;
  } else if (action === 'suspend' || action === 'ban') {
    if (!reason) throw new Error('A reason is required for suspend or ban.');
    const restricted = setVenomPlatformOverride({ guildId: targetGuildId, status: action === 'ban' ? 'banned' : 'suspended', reason, actorId: interaction.user.id });
    reconcileVenomServerSlots(targetGuildId, restricted.paidQuantity, restricted.membershipStatus);
    await Promise.all(listServers(targetGuildId).map((server) => rce.disconnect(targetGuildId, server.id)));
  } else if (action === 'reactivate') {
    await requireService(billing).clearPlatformOverride(targetGuildId, interaction.user.id);
  } else if (action === 'reconcile') {
    await requireService(billing).reconcileGuild(targetGuildId);
  } else if (action === 'recover') {
    if (!onboarding) throw new Error('VenomBot onboarding recovery is unavailable.');
    await onboarding.handleMembershipActivated(targetGuildId);
  } else {
    throw new Error('Unknown platform support action.');
  }
  recordAudit({
    guildId: targetGuildId, actorId: interaction.user.id, actorTag: interaction.user.tag,
    action: `venom.support.${action}`, target: targetGuildId,
    details: JSON.stringify({ reason: reason ?? null }),
  });
  await ensureVenomControlCenter(targetGuild).catch(() => undefined);
  await interaction.editReply({ embeds: [buildVenomStatusEmbed(targetGuildId).setDescription(`Platform support action **${action}** completed and was audited.`)] });
}

export async function handleVenomCommand(
  interaction: ChatInputCommandInteraction,
  billing: VenomBillingService | null,
  onboarding: VenomOnboardingService | null = null,
): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.reply({ content: 'VenomBot commands are available only inside a Discord guild.', ephemeral: true });
    return;
  }
  const subcommand = interaction.options.getSubcommand();
  try {
    if (subcommand === 'support') {
      await handlePlatformSupport(interaction, billing, onboarding);
      return;
    }
    if (!(await requireVenomSetupAuthority(interaction))) return;
    if (subcommand === 'status' || subcommand === 'billing') {
      await interaction.reply({ embeds: [buildVenomStatusEmbed(guildId)], ephemeral: true });
      if (interaction.guild) await ensureVenomControlCenter(interaction.guild).catch(() => undefined);
      return;
    }
    if (subcommand === 'control') {
      if (!interaction.guild) throw new Error('Discord guild state is unavailable.');
      await interaction.deferReply({ ephemeral: true });
      const center = await ensureVenomControlCenter(interaction.guild);
      await interaction.editReply(`Control Center is ready in <#${center.channelId}>.`);
      return;
    }
    if (subcommand === 'diagnostics') {
      if (!interaction.guild) throw new Error('Discord guild state is unavailable.');
      await interaction.reply({ embeds: [buildVenomDiagnosticsEmbed(interaction.guild)], ephemeral: true });
      return;
    }
    if (subcommand === 'servers') {
      const action = interaction.options.getString('action', true);
      if (action === 'list') {
        await interaction.reply({
          embeds: [buildVenomServersEmbed(guildId, 0)],
          components: buildVenomServerPagination(guildId, interaction.user.id, 0),
          ephemeral: true,
        });
        return;
      }
      if (action === 'add') {
        if (!onboarding || !billing) throw new Error('Secure VenomBot gameserver onboarding is temporarily unavailable.');
        const current = getVenomSubscription(guildId) ?? ensurePendingVenomSubscription(guildId);
        const requested = current.membershipStatus === 'internal' ? 1 : Math.min(100, Math.max(1, current.paidQuantity + 1));
        await continueOwnedOnboarding(interaction, onboarding, requested);
        return;
      }
      if (action === 'remove') {
        const serverId = interaction.options.getString('server');
        if (!serverId) throw new Error('Choose a server ID to remove.');
        const server = getServer(guildId, serverId);
        if (!server) throw new Error('That gameserver does not exist in this guild.');
        await interaction.reply({
          embeds: [new EmbedBuilder().setColor(0xef4444).setTitle('Remove gameserver?')
            .setDescription(`This will disconnect and delete **${server.label}** (\`${server.id}\`), remove its encrypted RCON secret, and release its endpoint claim. Billing quantity does not change automatically.`)],
          components: [buildServerRemovalConfirmation(guildId, server.id, interaction.user.id)], ephemeral: true,
        });
        return;
      }
      throw new Error('Unknown gameserver action.');
    }
    if (subcommand === 'setup' || subcommand === 'checkout') {
      if (!onboarding || !billing) throw new Error('Secure VenomBot onboarding is temporarily unavailable.');
      const current = getVenomSubscription(guildId) ?? ensurePendingVenomSubscription(guildId);
      if (current.membershipStatus === 'internal') {
        await interaction.reply({ embeds: [buildVenomStatusEmbed(guildId).setDescription('This internal tenant has unrestricted VenomBot access and does not require onboarding or billing.')], ephemeral: true });
        return;
      }
      await continueOwnedOnboarding(interaction, onboarding, interaction.options.getInteger('slots', true));
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    const service = requireService(billing);
    const current = getVenomSubscription(guildId) ?? ensurePendingVenomSubscription(guildId);
    if (current.membershipStatus === 'internal') {
      await interaction.editReply({ embeds: [buildVenomStatusEmbed(guildId).setDescription('This internal tenant has unrestricted access and does not require billing.')] });
      return;
    }
    if (subcommand === 'portal') {
      const url = await service.createPortal(guildId);
      await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x635bff).setTitle('Stripe customer portal').setDescription('Manage payment methods, invoices and cancellation securely in Stripe.')], components: [linkRow('Open billing portal', url)] });
    } else if (subcommand === 'add-slots') {
      const amount = interaction.options.getInteger('amount', true);
      await service.addSlots(guildId, amount);
      await interaction.editReply({ embeds: [buildVenomStatusEmbed(guildId).setDescription(`Requested **${amount}** additional slot${amount === 1 ? '' : 's'}. Capacity appears only after Stripe confirms the paid quantity.`)] });
    } else if (subcommand === 'remove-slots') {
      const quantity = interaction.options.getInteger('quantity', true);
      const before = getVenomSubscription(guildId);
      const updated = service.scheduleSlotReduction(guildId, quantity);
      const reductionCancelled = before?.pendingQuantityEffectiveAt != null && quantity === updated.paidQuantity;
      await interaction.editReply({
        embeds: [buildVenomStatusEmbed(guildId).setDescription(reductionCancelled
          ? `Scheduled slot reduction cancelled. Renewal capacity remains **${updated.paidQuantity}**.`
          : `Slot quantity will change to **${quantity}** at the next renewal. Set quantity to the current paid value to cancel this reduction.`)],
      });
    } else if (subcommand === 'cancel') {
      await service.cancelAtPeriodEnd(guildId);
      await interaction.editReply({ embeds: [buildVenomStatusEmbed(guildId).setDescription('Cancellation is scheduled for the end of the current billing period.')] });
    } else {
      throw new Error('Unknown VenomBot billing action.');
    }
    if (interaction.guild) await ensureVenomControlCenter(interaction.guild).catch(() => undefined);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 1000) : 'Unexpected VenomBot error.';
    const payload = { embeds: [new EmbedBuilder().setColor(0xef4444).setTitle('VenomBot action failed').setDescription(message)] };
    if (interaction.deferred) await interaction.editReply(payload);
    else if (!interaction.replied) await interaction.reply({ ...payload, ephemeral: true });
  }
}

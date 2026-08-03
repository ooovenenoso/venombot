import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from 'discord.js';
import { requireAuthz } from '../../discord/authz.js';
import { listServers } from '../../db/repositories/servers.js';
import {
  getAgentConfig,
  listEntityPrices,
  listItemPrices,
  removeAgentBlock,
  removeEntityPrice,
  removeItemPrice,
  setAgentBlock,
  setAgentEnabled,
  setAgentModel,
  setEntityPrice,
  setItemPrice,
  upsertAgentConfig,
} from '../../db/repositories/agent-support.js';
import { formatMoney } from './pricing.js';
import { RUST_ITEMS } from '../kit-builder/item-catalog.js';
import { AGENT_SUPPORT_ENTITIES } from './entity-catalog.js';
import type { AgentManager } from './manager.js';
import { loadEnv } from '../../env.js';
import { buildCommerceDashboardUrl } from '../../saas/commerce-link.js';

const server = (o: any) => o.setName('server').setDescription('Rust server').setRequired(true).setAutocomplete(true);
const player = (o: any) => o.setName('user').setDescription('Discord user').setRequired(true);

export const agentSupportAdminCommandData = new SlashCommandBuilder()
  .setName('agentsupport-admin')
  .setDescription('Configure the AgentSupport module')
  .setDefaultMemberPermissions(0)
  .addSubcommand((x) => x.setName('enable').setDescription('Enable AgentSupport on a server').addStringOption(server))
  .addSubcommand((x) => x.setName('disable').setDescription('Disable AgentSupport on a server').addStringOption(server))
  .addSubcommand((x) => x.setName('status').setDescription('View AgentSupport status').addStringOption(server))
  .addSubcommand((x) =>
    x
      .setName('configure')
      .setDescription('Update AgentSupport configuration')
      .addStringOption(server)
      .addStringOption((o) => o.setName('currency').setDescription('Currency code (USD,EUR,GBP,MXN)'))
      .addIntegerOption((o) => o.setName('max_item_amount').setDescription('Max amount per item line'))
      .addIntegerOption((o) => o.setName('max_entities').setDescription('Max distinct entity lines per proposal'))
      .addIntegerOption((o) => o.setName('conversation_window_minutes').setDescription('Session idle timeout'))
      .addIntegerOption((o) => o.setName('max_proposal_minutes').setDescription('Proposal payment timeout'))
      .addIntegerOption((o) => o.setName('base_fee_cents').setDescription('Base fee per proposal'))
      .addIntegerOption((o) => o.setName('message_fee_cents').setDescription('Per-message fee'))
      .addBooleanOption((o) => o.setName('chaos_mode').setDescription('Allow chaos-mode entities'))
      .addBooleanOption((o) => o.setName('allow_target_teleport').setDescription('Allow target teleport'))
      .addBooleanOption((o) => o.setName('require_player_online').setDescription('Require online for delivery'))
      .addBooleanOption((o) => o.setName('block_explosives').setDescription('Block explosives'))
      .addBooleanOption((o) => o.setName('block_raid').setDescription('Block raid tools'))
      .addStringOption((o) => o.setName('model').setDescription('MiniMax model identifier')),
  )
  .addSubcommand((x) =>
    x
      .setName('block')
      .setDescription('Block a user from AgentSupport')
      .addStringOption(server)
      .addUserOption(player)
      .addStringOption((o) => o.setName('reason').setDescription('Reason').setRequired(true).setMaxLength(300)),
  )
  .addSubcommand((x) => x.setName('unblock').setDescription('Unblock a user from AgentSupport').addStringOption(server).addUserOption(player))
  .addSubcommand((x) => x.setName('provider-test').setDescription('Test MiniMax connectivity').addStringOption(server))
  .addSubcommand((x) =>
    x
      .setName('payment-config')
      .setDescription('Read or update AgentSupport Economy payment config (currency rate and anti-farming limits)')
      .addStringOption(server)
      .addStringOption((o) =>
        o.setName('setting').setDescription('Which setting to read or update').setRequired(false).addChoices(
          { name: 'credits-per-usd', value: 'credits-per-usd' },
          { name: 'economy-cooldown (seconds, 0 disables)', value: 'economy-cooldown' },
          { name: 'economy-daily-cap (Credits/user/24h, 0 disables)', value: 'economy-daily-cap' },
        ),
      )
      .addIntegerOption((o) => o.setName('value').setDescription('Integer value (credits-per-usd >=1, cooldown 0-86400, daily-cap 0-100M)').setRequired(false).setMinValue(0).setMaxValue(100_000_000)),
  )
  .addSubcommand((x) =>
    x
      .setName('price-set')
      .setDescription('Set per-item or per-entity unit price')
      .addStringOption(server)
      .addStringOption((o) => o.setName('kind').setDescription('Item or entity').setRequired(true).addChoices({ name: 'item', value: 'item' }, { name: 'entity', value: 'entity' }))
      .addStringOption((o) => o.setName('shortname').setDescription('Item/entity shortname').setRequired(true).setAutocomplete(true))
      .addNumberOption((o) => o.setName('price').setDescription('Unit price in major units (e.g. 0.50)').setRequired(true))
      .addStringOption((o) => o.setName('currency').setDescription('Currency override (USD,EUR,GBP,MXN)')),
  )
  .addSubcommand((x) =>
    x
      .setName('price-remove')
      .setDescription('Remove a price override')
      .addStringOption(server)
      .addStringOption((o) => o.setName('kind').setDescription('Item or entity').setRequired(true).addChoices({ name: 'item', value: 'item' }, { name: 'entity', value: 'entity' }))
      .addStringOption((o) => o.setName('shortname').setDescription('Item/entity shortname').setRequired(true)),
  )
  .addSubcommand((x) =>
    x
      .setName('price-list')
      .setDescription('List price overrides')
      .addStringOption(server)
      .addStringOption((o) => o.setName('kind').setDescription('Item or entity').setRequired(true).addChoices({ name: 'item', value: 'item' }, { name: 'entity', value: 'entity' }))
      .addStringOption((o) => o.setName('currency').setDescription('Currency filter')),
  )
  .addSubcommand((x) =>
    x
      .setName('fulfillments')
      .setDescription('Inspect fulfillment steps for a proposal')
      .addStringOption((o) => o.setName('proposal_id').setDescription('Proposal id').setRequired(true)),
  )
  .addSubcommand((x) =>
    x
      .setName('history')
      .setDescription('List proposals on a server with filters')
      .addStringOption(server)
      .addUserOption((o) => o.setName('user').setDescription('Filter by Discord user'))
      .addStringOption((o) => o.setName('status').setDescription('Filter by status').addChoices(
        { name: 'pending_payment', value: 'pending_payment' },
        { name: 'paid', value: 'paid' },
        { name: 'fulfilled', value: 'fulfilled' },
        { name: 'failed', value: 'failed' },
        { name: 'refunded', value: 'refunded' },
        { name: 'expired', value: 'expired' },
        { name: 'cancelled', value: 'cancelled' },
      ))
      .addIntegerOption((o) => o.setName('limit').setDescription('Maximum rows').setRequired(false).setMinValue(1).setMaxValue(50)),
  )
  .addSubcommand((x) =>
    x
      .setName('proposal-info')
      .setDescription('Show full proposal + fulfillments + events')
      .addStringOption((o) => o.setName('proposal_id').setDescription('Proposal id').setRequired(true)),
  )
  .addSubcommand((x) =>
    x
      .setName('refund')
      .setDescription('Refund a paid/fulfilled proposal and cancel its fulfillments')
      .addStringOption((o) => o.setName('proposal_id').setDescription('Proposal id').setRequired(true)),
  )
  .addSubcommand((x) =>
    x
      .setName('retry')
      .setDescription('Force-retry pending/failed steps for a paid/failed proposal')
      .addStringOption((o) => o.setName('proposal_id').setDescription('Proposal id').setRequired(true)),
  )
  .addSubcommand((x) =>
    x
      .setName('revenue')
      .setDescription('Show revenue totals per currency')
      .addStringOption(server)
      .addIntegerOption((o) => o.setName('days').setDescription('Only proposals paid within last N days').setRequired(false).setMinValue(1).setMaxValue(365)),
  )
  .addSubcommand((x) =>
    x
      .setName('connect')
      .setDescription('Open the private Stripe Connect web dashboard'),
  )
  .addSubcommand((x) =>
    x
      .setName('fulfillments')
      .setDescription('Open the private Stripe Connect web dashboard'),
  )
  .toJSON();

export async function agentSupportAdminAutocomplete(i: AutocompleteInteraction) {
  const g = i.guildId ?? '';
  const f = i.options.getFocused(true);
  const q = String(f.value).toLowerCase();
  const s = i.options.getString('server') ?? '';
  if (f.name === 'server') {
    return i.respond(
      listServers(g)
        .filter((x) => `${x.id} ${x.label}`.toLowerCase().includes(q))
        .slice(0, 25)
        .map((x) => ({ name: `${x.label} (${x.id})`, value: x.id })),
    );
  }
  if (f.name === 'shortname') {
    const kind = i.options.getString('kind') ?? '';
    const pool = kind === 'entity'
      ? AGENT_SUPPORT_ENTITIES.map((e) => `${e.shortname} (${e.name})`)
      : RUST_ITEMS.map((it) => `${it.shortname} (${it.name})`);
    return i.respond(
      pool
        .filter((line) => line.toLowerCase().includes(q))
        .slice(0, 25)
        .map((line) => ({ name: line.slice(0, 100), value: line.split(' ')[0] })),
    );
  }
}

export async function handleAgentSupportAdmin(i: ChatInputCommandInteraction, _manager: AgentManager): Promise<void> {
  if (!(await requireAuthz(i, 'admin'))) return;
  const ctx: any = (i as any).client;
  const g = i.guildId!;
  const sub = i.options.getSubcommand();
  const s = i.options.getString('server') ?? '';
  await i.deferReply({ ephemeral: true });
  try {
    if (sub === 'enable') {
      const cfg = setAgentEnabled(g, s, true, i.user.id);
      // If the guild has Stripe credentials that were already verified (stripe_secret_key +
      // stripe_verified_account are both populated) but stripe_enabled was somehow still 0,
      // turn it on now. This happens because the previous stripe-config flow only set the
      // AgentSupport only uses Economy. No Stripe self-healing needed here.
      const finalCfg = getAgentConfig(g, s);
      return void await i.editReply(`AgentSupport **enabled** on ${s}. Payments use **Economy (Credits)**.`);
    }
    if (sub === 'disable') {
      setAgentEnabled(g, s, false, i.user.id);
      return void await i.editReply(`AgentSupport **disabled** on ${s}.`);
    }
    if (sub === 'status') {
      const cfg = getAgentConfig(g, s);
      return void await i.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle(`AgentSupport · ${s}`)
            .setColor(cfg.enabled ? 0x55cc55 : 0xcc5555)
            .addFields(
              { name: 'Enabled', value: cfg.enabled ? 'yes' : 'no', inline: true },
              { name: 'Model', value: cfg.model, inline: true },
              { name: 'Currency', value: cfg.currency, inline: true },
              { name: 'Chaos Mode', value: cfg.chaosMode ? 'on' : 'off', inline: true },
              { name: 'Block Explosives', value: cfg.blockExplosives ? 'on' : 'off', inline: true },
              { name: 'Block Raid', value: cfg.blockRaid ? 'on' : 'off', inline: true },
              { name: 'Require Online', value: cfg.requirePlayerOnline ? 'on' : 'off', inline: true },
              { name: 'Payment method', value: 'Credits (Economy)', inline: true },
              { name: 'Credits per USD', value: String(cfg.creditsPerUsd), inline: true },
              { name: 'Economy cooldown', value: `${cfg.economyMinSecondsBetweenPayments}s`, inline: true },
              { name: 'Economy daily cap', value: `${cfg.economyDailySpendCapCredits} Credits`, inline: true },
              { name: 'Max item amount', value: String(cfg.maxItemAmount), inline: true },
              { name: 'Max entities', value: String(cfg.maxEntities), inline: true },
              { name: 'Window (min)', value: String(cfg.conversationWindowMinutes), inline: true },
              { name: 'Proposal (min)', value: String(cfg.maxProposalMinutes), inline: true },
              { name: 'Base fee', value: `${cfg.baseFeeCents} cents`, inline: true },
              { name: 'Message fee', value: `${cfg.messageFeeCents} cents`, inline: true },
            ),
        ],
      });
    }
    if (sub === 'configure') {
      const input: any = {};
      const currency = i.options.getString('currency');
      if (currency) input.currency = currency.toUpperCase();
      const max_item_amount = i.options.getInteger('max_item_amount');
      if (max_item_amount !== null) input.maxItemAmount = max_item_amount;
      const max_entities = i.options.getInteger('max_entities');
      if (max_entities !== null) input.maxEntities = max_entities;
      const conversation_window_minutes = i.options.getInteger('conversation_window_minutes');
      if (conversation_window_minutes !== null) input.conversationWindowMinutes = conversation_window_minutes;
      const max_proposal_minutes = i.options.getInteger('max_proposal_minutes');
      if (max_proposal_minutes !== null) input.maxProposalMinutes = max_proposal_minutes;
      const base_fee_cents = i.options.getInteger('base_fee_cents');
      if (base_fee_cents !== null) input.baseFeeCents = base_fee_cents;
      const message_fee_cents = i.options.getInteger('message_fee_cents');
      if (message_fee_cents !== null) input.messageFeeCents = message_fee_cents;
      const chaos_mode = i.options.getBoolean('chaos_mode');
      if (chaos_mode !== null) input.chaosMode = chaos_mode;
      const allow_target_teleport = i.options.getBoolean('allow_target_teleport');
      if (allow_target_teleport !== null) input.allowTargetTeleport = allow_target_teleport;
      const require_player_online = i.options.getBoolean('require_player_online');
      if (require_player_online !== null) input.requirePlayerOnline = require_player_online;
      const block_explosives = i.options.getBoolean('block_explosives');
      if (block_explosives !== null) input.blockExplosives = block_explosives;
      const block_raid = i.options.getBoolean('block_raid');
      if (block_raid !== null) input.blockRaid = block_raid;
      const model = i.options.getString('model');
      if (model) setAgentModel(g, s, model, i.user.id);
      upsertAgentConfig(g, s, input, i.user.id);
      return void await i.editReply(`AgentSupport configuration updated on ${s}.`);
    }
    if (sub === 'block') {
      const u = i.options.getUser('user', true);
      setAgentBlock(g, u.id, i.options.getString('reason', true), i.user.id);
      return void await i.editReply(`User <@${u.id}> blocked from AgentSupport.`);
    }
    if (sub === 'unblock') {
      const u = i.options.getUser('user', true);
      const ok = removeAgentBlock(g, u.id);
      return void await i.editReply(ok ? `User <@${u.id}> unblocked from AgentSupport.` : 'User was not blocked.');
    }
    if (sub === 'provider-test') {
      const { testAgentConnection } = await import('./minimax-client.js');
      const plan = await testAgentConnection(getAgentConfig(g, s).model);
      return void await i.editReply(`MiniMax reachable. Plan keys: ${Object.keys(plan || {}).join(', ')}`);
    }
    if (sub === 'payment-config') {
      const cfg = getAgentConfig(g, s);
      const setting = i.options.getString('setting');
      const value = i.options.getInteger('value');
      if (!setting) {
        return void await i.editReply(`Current AgentSupport Economy config on \`${s}\`:\n- Payment method: **Credits (Economy)**\n- Credits per USD: **${cfg.creditsPerUsd}**\n- Economy cooldown: **${cfg.economyMinSecondsBetweenPayments}s**\n- Economy daily cap: **${cfg.economyDailySpendCapCredits} Credits/user/24h**\n\nPass \`setting:credits-per-usd value:100\`, \`setting:economy-cooldown value:30\`, or \`setting:economy-daily-cap value:5000\`.`);
      }
      if (setting === 'credits-per-usd') {
        if (value === null) {
          return void await i.editReply(`Current ratio on \`${s}\`: **${cfg.creditsPerUsd} Credits per USD**. Pass \`value:\` to update.`);
        }
        if (value < 1) {
          return void await i.editReply('Credits per USD must be at least 1.');
        }
        const next = upsertAgentConfig(g, s, { creditsPerUsd: value } as any, i.user.id);
        return void await i.editReply(`AgentSupport Credits-per-USD on \`${s}\` updated to **${next.creditsPerUsd}**. New proposals will use this ratio; existing proposals keep the snapshot they were created with.`);
      }
      if (setting === 'economy-cooldown') {
        if (value === null) {
          return void await i.editReply(`Current Economy cooldown on \`${s}\`: **${cfg.economyMinSecondsBetweenPayments}s**. Pass \`value:\` to update (0 disables).`);
        }
        if (value > 86_400) {
          return void await i.editReply('Cooldown must be between 0 and 86400 seconds.');
        }
        const next = upsertAgentConfig(g, s, { economyMinSecondsBetweenPayments: value } as any, i.user.id);
        return void await i.editReply(`AgentSupport Economy cooldown on \`${s}\` set to **${next.economyMinSecondsBetweenPayments}s**.`);
      }
      if (setting === 'economy-daily-cap') {
        if (value === null) {
          return void await i.editReply(`Current Economy daily cap on \`${s}\`: **${cfg.economyDailySpendCapCredits} Credits/user/24h**. Pass \`value:\` to update (0 disables).`);
        }
        const next = upsertAgentConfig(g, s, { economyDailySpendCapCredits: value } as any, i.user.id);
        return void await i.editReply(`AgentSupport Economy daily cap on \`${s}\` set to **${next.economyDailySpendCapCredits} Credits/user/24h**.`);
      }
      return void await i.editReply('Unknown setting. Use `credits-per-usd`, `economy-cooldown`, or `economy-daily-cap`.');
    }
    if (sub === 'price-set') {
      const kind = i.options.getString('kind', true);
      const shortname = i.options.getString('shortname', true);
      const price = i.options.getNumber('price', true);
      const cfg = getAgentConfig(g, s);
      const currency = (i.options.getString('currency') ?? cfg.currency).toUpperCase();
      if (price < 0) return void await i.editReply('Price must be non-negative.');
      if (kind === 'item' && !RUST_ITEMS.some((x) => x.shortname === shortname.toLowerCase())) {
        return void await i.editReply(`Unknown item shortname "${shortname}".`);
      }
      if (kind === 'entity' && !AGENT_SUPPORT_ENTITIES.some((x) => x.shortname === shortname.toLowerCase())) {
        return void await i.editReply(`Unknown entity shortname "${shortname}".`);
      }
      const cents = Math.round(price * 100);
      if (kind === 'item') setItemPrice(g, s, shortname, cents, currency, i.user.id);
      else setEntityPrice(g, s, shortname, cents, currency, i.user.id);
      return void await i.editReply(`${kind} \`${shortname.toLowerCase()}\` → ${formatMoney(cents, currency)} (${currency})`);
    }
    if (sub === 'price-remove') {
      const kind = i.options.getString('kind', true);
      const shortname = i.options.getString('shortname', true);
      const ok = kind === 'item' ? removeItemPrice(g, s, shortname) : removeEntityPrice(g, s, shortname);
      return void await i.editReply(ok ? `${kind} \`${shortname.toLowerCase()}\` price override removed.` : `No override found for ${kind} \`${shortname.toLowerCase()}\`.`);
    }
    if (sub === 'price-list') {
      const kind = i.options.getString('kind', true);
      const currency = i.options.getString('currency');
      const list = (kind === 'item' ? listItemPrices(g, s, currency ?? undefined) : listEntityPrices(g, s, currency ?? undefined));
      if (!list.length) return void await i.editReply(`No ${kind} price overrides for ${s}${currency ? ` in ${currency.toUpperCase()}` : ''}.`);
      const lines = list.slice(0, 50).map((p) => `\`${p.shortname}\` — ${formatMoney(p.unitPriceCents, p.currency)}`);
      return void await i.editReply({ embeds: [new EmbedBuilder().setTitle(`AgentSupport · ${kind} prices · ${s}`).setColor(0x55aaff).setDescription(lines.join('\n'))] });
    }
    if (sub === 'fulfillments') {
      const proposalId = i.options.getString('proposal_id', true);
      const rows = _manager.listFulfillments(g, proposalId);
      if (!rows.length) return void await i.editReply(`No fulfillment steps for proposal \`${proposalId}\`.`);
      const lines = rows.map((r: any) => `\`${r.id}\` step ${r.step} · ${r.actionType} · ${r.status} · attempts ${r.attempts}/${r.maxAttempts}${r.lastError ? ` · ${r.lastError.slice(0, 80)}` : ''}`);
      return void await i.editReply({ embeds: [new EmbedBuilder().setTitle(`Fulfillments · ${proposalId}`).setColor(0x55aaff).setDescription(lines.slice(0, 50).join('\n'))] });
    }
    if (sub === 'history') {
      const user = i.options.getUser('user');
      const status = i.options.getString('status');
      const limit = i.options.getInteger('limit') ?? 20;
      const rows = _manager.listHistory({
        guildId: g,
        serverId: s,
        userId: user?.id,
        status,
        limit,
      });
      if (!rows.length) return void await i.editReply('No proposals match these filters.');
      const embed = new EmbedBuilder().setTitle(`AgentSupport · History · ${s}`).setColor(0x55aaff);
      embed.setDescription(rows.map((p) => `\`${p.id}\` · ${p.status} · ${formatMoney(p.totalCents, p.currency)} · <@${p.userId}> · ${new Date(p.createdAt).toISOString().slice(0, 19)}`).join('\n'));
      return void await i.editReply({ embeds: [embed] });
    }
    if (sub === 'proposal-info') {
      const proposalId = i.options.getString('proposal_id', true);
      const rows = _manager.listHistory({ guildId: g, status: null, limit: 200 });
      const p = rows.find((x) => x.id === proposalId);
      if (!p) return void await i.editReply('Proposal not found in this guild.');
      const fulfills = _manager.listFulfillments(g, proposalId);
      const events = _manager.listEvents(g, proposalId);
      const embed = new EmbedBuilder().setTitle(`Proposal ${p.id}`).setColor(0xaa66ff)
        .addFields(
          { name: 'Status', value: p.status, inline: true },
          { name: 'User', value: `<@${p.userId}> (${p.ign})`, inline: true },
          { name: 'Server', value: p.serverId, inline: true },
          { name: 'Total', value: formatMoney(p.totalCents, p.currency), inline: true },
          { name: 'Delivery', value: p.deliveryMode, inline: true },
          { name: 'Kit', value: p.kitName ?? 'n/a', inline: true },
          { name: 'Created', value: new Date(p.createdAt).toISOString(), inline: false },
          { name: 'Expires', value: new Date(p.expiresAt).toISOString(), inline: true },
          { name: 'Paid', value: p.paidAt ? new Date(p.paidAt).toISOString() : '—', inline: true },
          { name: 'Fulfilled', value: p.fulfilledAt ? new Date(p.fulfilledAt).toISOString() : '—', inline: true },
        );
      if (fulfills.length) {
        embed.addFields({ name: `Fulfillments (${fulfills.length})`, value: fulfills.slice(0, 10).map((f: any) => `step ${f.step} · ${f.actionType} · ${f.status} · attempts ${f.attempts}/${f.maxAttempts}${f.lastError ? ` · ${String(f.lastError).slice(0, 60)}` : ''}`).join('\n'), inline: false });
      }
      if (events.length) {
        embed.addFields({ name: `Recent events (${events.length})`, value: events.slice(-10).map((e) => `${e.at.slice(11, 19)} · ${e.kind}`).join('\n'), inline: false });
      }
      return void await i.editReply({ embeds: [embed] });
    }
    if (sub === 'refund') {
      const proposalId = i.options.getString('proposal_id', true);
      const result = await _manager.refundProposal(g, proposalId, i.user.id);
      if (!result.ok) return void await i.editReply(`Refund failed: ${result.reason}`);
      const channelLabel = result.channel === 'economy'
        ? `Economy wallet${typeof result.ledgerId === 'number' ? ` (ledger \`#${result.ledgerId}\`)` : ''}`
        : 'Stripe';
      return void await i.editReply(`Proposal \`${proposalId}\` refunded via ${channelLabel}. Fulfillment cancelled.`);
    }
    if (sub === 'retry') {
      const proposalId = i.options.getString('proposal_id', true);
      const result = _manager.retryProposal(g, proposalId, i.user.id);
      if (!result.ok) return void await i.editReply(`Retry failed: ${result.reason}`);
      return void await i.editReply(`Proposal \`${proposalId}\`: reset **${result.reset}** step(s); next poll will re-execute.`);
    }
    if (sub === 'revenue') {
      const days = i.options.getInteger('days');
      const sinceIso = days ? new Date(Date.now() - days * 86_400_000).toISOString() : undefined;
      const totals = _manager.revenue(g, s, sinceIso ?? null);
      const embed = new EmbedBuilder().setTitle(`AgentSupport · Revenue${sinceIso ? ` · last ${days}d` : ''}`).setColor(0x55cc55);
      embed.addFields(
        { name: 'Paid', value: String(totals.paidCount), inline: true },
        { name: 'Fulfilled', value: String(totals.fulfilledCount), inline: true },
        { name: 'Refunded', value: String(totals.refundedCount), inline: true },
        { name: 'Failed', value: String(totals.failedCount), inline: true },
      );
      const lines = Object.entries(totals.byCurrency).map(([cur, b]) => `${cur}: paid ${b.paid} · gross ${formatMoney(b.gross, cur)} · refunded ${formatMoney(b.refunded, cur)} · net ${formatMoney(b.net, cur)}`);
      if (lines.length) embed.addFields({ name: 'By currency', value: lines.join('\n'), inline: false });
      else embed.addFields({ name: 'By currency', value: '_(none)_', inline: false });
      return void await i.editReply({ embeds: [embed] });
    }
    if (sub === 'connect') {
      const connect = await import('../../saas/connect-service.js');
      const service = connect.getConnectService();
      if (!service.isEnabled()) return void await i.editReply('Connect is currently disabled in this environment.');
      if (!service.hasClient()) return void await i.editReply('Stripe platform key is unavailable.');
      const env = loadEnv();
      if (!env.VENOM_PUBLIC_BASE_URL || !env.VENOM_COMMERCE_LINK_SECRET) {
        return void await i.editReply('The private Connect dashboard is not configured.');
      }
      const dashboardUrl = buildCommerceDashboardUrl(env.VENOM_PUBLIC_BASE_URL, g, env.VENOM_COMMERCE_LINK_SECRET, 900);
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setURL(dashboardUrl)
          .setLabel('Open Connect Control Deck')
          .setEmoji('🕸️'),
      );
      return void await i.editReply({
        embeds: [new EmbedBuilder()
          .setTitle('Stripe Connect moved to the web')
          .setDescription('Open the private Control Deck to start onboarding, review live Stripe readiness, continue verification, or disconnect safely.')
          .setColor(0x69ff38)
          .addFields(
            { name: 'Guild scoped', value: 'This link can manage Connect only for this Discord server.', inline: true },
            { name: 'Short lived', value: 'The operator pass expires in 15 minutes.', inline: true },
            { name: 'No secrets in Discord', value: 'Banking and identity details stay on Stripe-hosted pages.', inline: false },
          )
          .setFooter({ text: 'Discord is the secure front door. The web is the control surface.' })],
        components: [row],
      });
    }
  } catch (e) {
    await i.editReply(`AgentSupport admin error: ${e instanceof Error ? e.message : String(e)}`);
  }
}
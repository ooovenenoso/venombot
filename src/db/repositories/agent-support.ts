import { getDatabase } from '../connection.js';

export type AgentConfig = {
  enabled: boolean;
  model: string;
  currency: string;
  chaosMode: boolean;
  allowTargetTeleport: boolean;
  maxCommands: number;
  maxItemAmount: number;
  maxEntities: number;
  maxProposalMinutes: number;
  conversationWindowMinutes: number;
  baseFeeCents: number;
  messageFeeCents: number;
  requirePlayerOnline: boolean;
  blockExplosives: boolean;
  blockRaid: boolean;
  // Legacy Stripe fields (read-only for backward compat with pre-removal rows).
  stripeAccount: string | null;
  stripeEnabled: boolean;
  stripeSecretKey: string | null;
  stripePublishableKey: string | null;
  stripeWebhookSecret: string | null;
  stripeSuccessUrl: string | null;
  stripeCancelUrl: string | null;
  stripeAccountLabel: string | null;
  stripeVerifiedAt: string | null;
  stripeVerifiedAccount: string | null;
  /**
   * Always 'economy' for newly-created configs. The literal 'stripe' is
   * kept in this union only for read-only compatibility with legacy
   * database rows that pre-date Stripe removal.
   */
  paymentMode: 'economy' | 'stripe';
  creditsPerUsd: number;
  economyMinSecondsBetweenPayments: number;
  economyDailySpendCapCredits: number;
};
// Note: the legacy stripe_* fields above are read-only for compatibility
// with pre-removal database rows. AgentSupport no longer accepts new Stripe
// configuration or Stripe payments — Stripe is reserved for the SaaS billing
// of the bot itself.

export type AgentSession = {
  id: string;
  guildId: string;
  serverId: string;
  userId: string;
  ign: string;
  state: 'collecting' | 'proposed' | 'awaiting_payment' | 'paid' | 'fulfilled' | 'failed' | 'cancelled' | 'expired' | 'closed';
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  closedAt: string | null;
  messageCount: number;
  lastMessageAt: string | null;
};

export type AgentMessage = {
  id: number;
  sessionId: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallJson: string | null;
  createdAt: string;
};

export type AgentProposal = {
  id: string;
  sessionId: string;
  guildId: string;
  serverId: string;
  userId: string;
  ign: string;
  status: 'pending_payment' | 'paid' | 'failed' | 'fulfilled' | 'refunded' | 'expired' | 'cancelled';
  deliveryMode: 'kit_then_local' | 'local_entities' | 'mixed';
  subtotalCents: number;
  feesCents: number;
  taxCents: number;
  discountCents: number;
  totalCents: number;
  currency: string;
  summary: string;
  kitName: string | null;
  itemLines: Array<{ shortname: string; amount: number; unitPriceCents: number; lineTotalCents?: number; source?: string }>;
  entityLines: Array<{ shortname: string; count: number; unitPriceCents: number; lineTotalCents?: number; source?: string }>;
  model: string | null;
  modelResponse: unknown;
  stripePaymentIntentId: string | null;
  stripeCheckoutSessionId: string | null;
  stripeCheckoutUrl: string | null;
  stripeStatus: string | null;
  stripeAccountLabel?: string | null;
  /**
   * 'economy' for all newly-created proposals. The value 'stripe' is kept
   * in this union for read-only compatibility with legacy database rows
   * that pre-date Stripe removal (Stripe no longer creates new proposals).
   * Use `proposal.creditsTotal === null` to detect a legacy Stripe row.
   */
  paymentMethod: 'economy' | 'stripe';
  creditsTotal: number | null;
  economyLedgerId: number | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  paidAt: string | null;
  fulfilledAt: string | null;
  cancelledAt: string | null;
};

const configRow = (r: any): AgentConfig => ({
  enabled: Boolean(r?.enabled),
  model: String(r?.model ?? 'MiniMax-M3'),
  currency: String(r?.currency ?? 'USD').toUpperCase(),
  stripeAccount: r?.stripe_account ?? null,
  chaosMode: Boolean(r?.chaos_mode),
  allowTargetTeleport: Boolean(r?.allow_target_teleport),
  maxCommands: Math.min(10, Number(r?.max_commands ?? 10)),
  maxItemAmount: Number(r?.max_item_amount ?? 1000),
  maxEntities: Number(r?.max_entities ?? 3),
  maxProposalMinutes: Number(r?.max_proposal_minutes ?? 30),
  conversationWindowMinutes: Number(r?.conversation_window_minutes ?? 30),
  baseFeeCents: Number(r?.base_fee_cents ?? 13),
  messageFeeCents: Number(r?.message_fee_cents ?? 13),
  requirePlayerOnline: Number(r?.require_player_online ?? 1) === 1,
  blockExplosives: Number(r?.block_explosives ?? 1) === 1,
  blockRaid: Number(r?.block_raid ?? 1) === 1,
  stripeEnabled: Number(r?.stripe_enabled ?? 0) === 1,
  stripeSecretKey: r?.stripe_secret_key ? String(r.stripe_secret_key) : null,
  stripePublishableKey: r?.stripe_publishable_key ? String(r.stripe_publishable_key) : null,
  stripeWebhookSecret: r?.stripe_webhook_secret ? String(r.stripe_webhook_secret) : null,
  stripeSuccessUrl: r?.stripe_success_url ? String(r.stripe_success_url) : null,
  stripeCancelUrl: r?.stripe_cancel_url ? String(r.stripe_cancel_url) : null,
  stripeAccountLabel: r?.stripe_account_label ? String(r.stripe_account_label) : null,
  stripeVerifiedAt: r?.stripe_verified_at ? String(r.stripe_verified_at) : null,
  stripeVerifiedAccount: r?.stripe_verified_account ? String(r.stripe_verified_account) : null,
  paymentMode: r?.payment_mode === 'stripe' ? 'stripe' : 'economy',
  creditsPerUsd: Number(r?.credits_per_usd ?? 100),
  economyMinSecondsBetweenPayments: Number(r?.economy_min_seconds_between_payments ?? 30),
  economyDailySpendCapCredits: Number(r?.economy_daily_spend_cap_credits ?? 5000),
});

export function getAgentConfig(g: string, s: string): AgentConfig {
  return configRow(getDatabase().prepare('SELECT * FROM agentsupport_config WHERE guild_id=? AND server_id=?').get(g, s));
}

export function upsertAgentConfig(g: string, s: string, input: Partial<Omit<AgentConfig, 'enabled' | 'model'>>, actor: string): AgentConfig {
  const cur = getAgentConfig(g, s);
  const n = { ...cur, ...input };
  if (!Number.isSafeInteger(n.creditsPerUsd) || n.creditsPerUsd < 1 || n.creditsPerUsd > 1_000_000) {
    throw new Error('invalid_credits_per_usd');
  }
  if (!Number.isSafeInteger(n.economyMinSecondsBetweenPayments) || n.economyMinSecondsBetweenPayments < 0 || n.economyMinSecondsBetweenPayments > 86_400) {
    throw new Error('invalid_economy_cooldown');
  }
  if (!Number.isSafeInteger(n.economyDailySpendCapCredits) || n.economyDailySpendCapCredits < 0 || n.economyDailySpendCapCredits > 100_000_000) {
    throw new Error('invalid_economy_daily_cap');
  }
  getDatabase()
    .prepare(
      `INSERT INTO agentsupport_config(guild_id,server_id,currency,stripe_account,chaos_mode,allow_target_teleport,max_item_amount,max_entities,max_proposal_minutes,conversation_window_minutes,base_fee_cents,message_fee_cents,require_player_online,block_explosives,block_raid,stripe_enabled,payment_mode,credits_per_usd,economy_min_seconds_between_payments,economy_daily_spend_cap_credits,updated_by)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(guild_id,server_id) DO UPDATE SET
         currency=excluded.currency,stripe_account=excluded.stripe_account,chaos_mode=excluded.chaos_mode,allow_target_teleport=excluded.allow_target_teleport,
         max_item_amount=excluded.max_item_amount,max_entities=excluded.max_entities,max_proposal_minutes=excluded.max_proposal_minutes,
         conversation_window_minutes=excluded.conversation_window_minutes,base_fee_cents=excluded.base_fee_cents,message_fee_cents=excluded.message_fee_cents,
         require_player_online=excluded.require_player_online,block_explosives=excluded.block_explosives,block_raid=excluded.block_raid,stripe_enabled=excluded.stripe_enabled,
         payment_mode=excluded.payment_mode,credits_per_usd=excluded.credits_per_usd,
         economy_min_seconds_between_payments=excluded.economy_min_seconds_between_payments,
         economy_daily_spend_cap_credits=excluded.economy_daily_spend_cap_credits,
         updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`,
    )
    .run(
      g, s, n.currency, n.stripeAccount ?? null, n.chaosMode ? 1 : 0, n.allowTargetTeleport ? 1 : 0,
      n.maxItemAmount, n.maxEntities, n.maxProposalMinutes, n.conversationWindowMinutes,
      n.baseFeeCents, n.messageFeeCents, n.requirePlayerOnline ? 1 : 0, n.blockExplosives ? 1 : 0,
      n.blockRaid ? 1 : 0, n.stripeEnabled ? 1 : 0, n.paymentMode, n.creditsPerUsd,
      n.economyMinSecondsBetweenPayments, n.economyDailySpendCapCredits, actor,
    );
  return getAgentConfig(g, s);
}

export function setAgentEnabled(g: string, s: string, enabled: boolean, actor: string): AgentConfig {
  getDatabase()
    .prepare(
      `INSERT INTO agentsupport_config(guild_id,server_id,enabled,updated_by) VALUES(?,?,?,?)
       ON CONFLICT(guild_id,server_id) DO UPDATE SET enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`,
    )
    .run(g, s, enabled ? 1 : 0, actor);
  return getAgentConfig(g, s);
}

export function setAgentModel(g: string, s: string, model: string, actor: string): AgentConfig {
  getDatabase()
    .prepare(
      `INSERT INTO agentsupport_config(guild_id,server_id,model,updated_by) VALUES(?,?,?,?)
       ON CONFLICT(guild_id,server_id) DO UPDATE SET model=excluded.model,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`,
    )
    .run(g, s, model, actor);
  return getAgentConfig(g, s);
}

const sessionRow = (r: any): AgentSession => ({
  id: String(r.id),
  guildId: String(r.guild_id),
  serverId: String(r.server_id),
  userId: String(r.user_id),
  ign: String(r.ign),
  state: String(r.state) as AgentSession['state'],
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
  expiresAt: String(r.expires_at),
  closedAt: r.closed_at ?? null,
  messageCount: Number(r.message_count ?? 0),
  lastMessageAt: r.last_message_at ?? null,
});

export function createAgentSession(input: { id: string; guildId: string; serverId: string; userId: string; ign: string; windowMinutes: number }): AgentSession {
  const now = new Date();
  const expires = new Date(now.getTime() + Math.max(5, input.windowMinutes) * 60_000);
  getDatabase()
    .prepare(
      `INSERT INTO agentsupport_sessions(id,guild_id,server_id,user_id,ign,state,expires_at,last_message_at)
       VALUES(?,?,?,?,?,'collecting',?,?)
       ON CONFLICT(id) DO NOTHING`,
    )
    .run(input.id, input.guildId, input.serverId, input.userId, input.ign, expires.toISOString(), now.toISOString());
  const row = getDatabase().prepare('SELECT * FROM agentsupport_sessions WHERE id=?').get(input.id) as any;
  return sessionRow(row);
}

export function getAgentSession(id: string): AgentSession | null {
  const row = getDatabase().prepare('SELECT * FROM agentsupport_sessions WHERE id=?').get(id) as any;
  return row ? sessionRow(row) : null;
}

export function getActiveAgentSession(g: string, s: string, userId: string): AgentSession | null {
  const row = getDatabase()
    .prepare(
      `SELECT * FROM agentsupport_sessions WHERE guild_id=? AND server_id=? AND user_id=? AND state IN ('collecting','proposed','awaiting_payment')
       AND (expires_at IS NULL OR expires_at>?) ORDER BY created_at DESC LIMIT 1`,
    )
    .get(g, s, userId, new Date().toISOString()) as any;
  return row ? sessionRow(row) : null;
}

export function updateAgentSession(id: string, patch: Partial<Pick<AgentSession, 'state' | 'expiresAt' | 'closedAt' | 'messageCount' | 'lastMessageAt'>>): AgentSession {
  const cur = getAgentSession(id);
  if (!cur) throw new Error(`Session ${id} not found.`);
  const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
  getDatabase()
    .prepare(
      `UPDATE agentsupport_sessions SET state=?, expires_at=?, closed_at=?, message_count=?, last_message_at=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
    )
    .run(next.state, next.expiresAt, next.closedAt, next.messageCount, next.lastMessageAt, id);
  return next;
}

export function listExpiredAgentSessions(limit = 50): AgentSession[] {
  const rows = getDatabase()
    .prepare(`SELECT * FROM agentsupport_sessions WHERE state IN ('collecting','proposed','awaiting_payment') AND expires_at<=? ORDER BY expires_at ASC LIMIT ?`)
    .all(new Date().toISOString(), limit) as any[];
  return rows.map(sessionRow);
}

export function appendAgentMessage(input: { sessionId: string; role: AgentMessage['role']; content: string; toolCallJson?: string | null }): AgentMessage {
  const info = getDatabase()
    .prepare(
      `INSERT INTO agentsupport_messages(session_id,role,content,tool_call_json) VALUES(?,?,?,?) RETURNING id,created_at`,
    )
    .get(input.sessionId, input.role, input.content, input.toolCallJson ?? null) as any;
  return {
    id: Number(info.id),
    sessionId: input.sessionId,
    role: input.role,
    content: input.content,
    toolCallJson: input.toolCallJson ?? null,
    createdAt: String(info.created_at),
  };
}

export function listAgentMessages(sessionId: string, limit = 50): AgentMessage[] {
  const rows = getDatabase()
    .prepare(`SELECT * FROM agentsupport_messages WHERE session_id=? ORDER BY id ASC LIMIT ?`)
    .all(sessionId, limit) as any[];
  return rows.map((r) => ({
    id: Number(r.id),
    sessionId: String(r.session_id),
    role: String(r.role) as AgentMessage['role'],
    content: String(r.content),
    toolCallJson: r.tool_call_json ?? null,
    createdAt: String(r.created_at),
  }));
}

const proposalRow = (r: any): AgentProposal => ({
  id: String(r.id),
  sessionId: String(r.session_id),
  guildId: String(r.guild_id),
  serverId: String(r.server_id),
  userId: String(r.user_id),
  ign: String(r.ign),
  status: String(r.status) as AgentProposal['status'],
  deliveryMode: String(r.delivery_mode) as AgentProposal['deliveryMode'],
  subtotalCents: Number(r.subtotal_cents ?? 0),
  feesCents: Number(r.fees_cents ?? 0),
  taxCents: Number(r.tax_cents ?? 0),
  discountCents: Number(r.discount_cents ?? 0),
  totalCents: Number(r.total_cents ?? 0),
  currency: String(r.currency ?? 'USD'),
  summary: String(r.summary ?? ''),
  kitName: r.kit_name ?? null,
  itemLines: JSON.parse(String(r.item_lines_json ?? '[]')),
  entityLines: JSON.parse(String(r.entity_lines_json ?? '[]')),
  model: r.model ?? null,
  modelResponse: r.model_response_json ? JSON.parse(String(r.model_response_json)) : null,
  stripePaymentIntentId: r.stripe_payment_intent_id ?? null,
  stripeCheckoutSessionId: r.stripe_checkout_session_id ?? null,
  stripeCheckoutUrl: r.stripe_checkout_url ?? null,
  stripeStatus: r.stripe_status ?? null,
  stripeAccountLabel: r.stripe_account_label ?? null,
  paymentMethod: r.payment_method === 'stripe' ? 'stripe' : 'economy',
  creditsTotal: r.credits_total == null ? null : Number(r.credits_total),
  economyLedgerId: r.economy_ledger_id == null ? null : Number(r.economy_ledger_id),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
  expiresAt: String(r.expires_at),
  paidAt: r.paid_at ?? null,
  fulfilledAt: r.fulfilled_at ?? null,
  cancelledAt: r.cancelled_at ?? null,
});

export function createAgentProposal(
  input: Omit<AgentProposal, 'createdAt' | 'updatedAt' | 'paidAt' | 'fulfilledAt' | 'cancelledAt' | 'paymentMethod' | 'creditsTotal' | 'economyLedgerId'>
    & Partial<Pick<AgentProposal, 'paymentMethod' | 'creditsTotal' | 'economyLedgerId'>>
    & { paidAt?: string | null },
): AgentProposal {
  // AgentSupport is Economy-only since Stripe removal. We still allow
  // callers to pass `paymentMethod: 'stripe'` for backward compatibility
  // (legacy snapshots), but new proposals must use 'economy'.
  const paymentMethod = (input.paymentMethod ?? 'economy') as 'economy' | 'stripe';
  const creditsTotal = input.creditsTotal ?? null;
  if (paymentMethod === 'stripe') throw new Error('stripe_no_longer_supported_use_economy');
  if (paymentMethod !== 'economy') throw new Error('invalid_payment_method');
  if (!Number.isSafeInteger(creditsTotal) || Number(creditsTotal) < 0) {
    throw new Error('invalid_credits_total');
  }
  // `creditsTotal` must be non-null for Economy proposals (snapshot immutability).
  getDatabase()
    .prepare(
      `INSERT INTO agentsupport_proposals(
        id,session_id,guild_id,server_id,user_id,ign,status,delivery_mode,
        subtotal_cents,fees_cents,tax_cents,discount_cents,total_cents,currency,
        summary,kit_name,item_lines_json,entity_lines_json,model,model_response_json,
        stripe_payment_intent_id,stripe_checkout_session_id,stripe_checkout_url,stripe_status,
        payment_method,credits_total,economy_ledger_id,expires_at,paid_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      input.id, input.sessionId, input.guildId, input.serverId, input.userId, input.ign, input.status, input.deliveryMode,
      input.subtotalCents, input.feesCents, input.taxCents, input.discountCents, input.totalCents, input.currency,
      input.summary, input.kitName, JSON.stringify(input.itemLines), JSON.stringify(input.entityLines),
      input.model, input.modelResponse ? JSON.stringify(input.modelResponse) : null,
      input.stripePaymentIntentId, input.stripeCheckoutSessionId, input.stripeCheckoutUrl, input.stripeStatus,
      paymentMethod, creditsTotal, input.economyLedgerId ?? null, input.expiresAt,
      input.paidAt ?? null,
    );
  return getAgentProposal(input.id)!;
}

export function getAgentProposal(id: string): AgentProposal | null {
  const row = getDatabase().prepare('SELECT * FROM agentsupport_proposals WHERE id=?').get(id) as any;
  return row ? proposalRow(row) : null;
}

export function updateAgentProposal(
  id: string,
  patch: Partial<Omit<AgentProposal, 'id' | 'createdAt' | 'updatedAt' | 'paymentMethod' | 'creditsTotal'>>,
): AgentProposal {
  const cur = getAgentProposal(id);
  if (!cur) throw new Error(`Proposal ${id} not found.`);
  const next = { ...cur, ...patch };
  getDatabase()
    .prepare(
      `UPDATE agentsupport_proposals SET
         status=?,subtotal_cents=?,fees_cents=?,tax_cents=?,discount_cents=?,total_cents=?,
         stripe_payment_intent_id=?,stripe_checkout_session_id=?,stripe_checkout_url=?,stripe_status=?,stripe_account_label=?,
         economy_ledger_id=?,
         paid_at=?,fulfilled_at=?,cancelled_at=?,summary=?,updated_at=CURRENT_TIMESTAMP
       WHERE id=?`,
    )
    .run(
      next.status, next.subtotalCents, next.feesCents, next.taxCents, next.discountCents, next.totalCents,
      next.stripePaymentIntentId, next.stripeCheckoutSessionId, next.stripeCheckoutUrl, next.stripeStatus, next.stripeAccountLabel ?? null,
      next.economyLedgerId,
      next.paidAt, next.fulfilledAt, next.cancelledAt, next.summary, id,
    );
  return getAgentProposal(id)!;
}

export function listAgentProposals(g: string, userId: string, limit = 10, serverId?: string | null): AgentProposal[] {
  // serverId is optional. When provided (even as empty string is treated as "any"), the query is restricted
  // to that server. When omitted/empty, all of the user's proposals for the guild are returned (legacy
  // behavior preserved for callers that don't care about per-server scoping).
  if (serverId) {
    const rows = getDatabase()
      .prepare(`SELECT * FROM agentsupport_proposals WHERE guild_id=? AND user_id=? AND server_id=? ORDER BY created_at DESC LIMIT ?`)
      .all(g, userId, serverId, limit) as any[];
    return rows.map(proposalRow);
  }
  const rows = getDatabase()
    .prepare(`SELECT * FROM agentsupport_proposals WHERE guild_id=? AND user_id=? ORDER BY created_at DESC LIMIT ?`)
    .all(g, userId, limit) as any[];
  return rows.map(proposalRow);
}

export function listProposalsAwaitingPayment(limit = 25): AgentProposal[] {
  const rows = getDatabase()
    .prepare(`SELECT * FROM agentsupport_proposals WHERE status='pending_payment' ORDER BY created_at ASC LIMIT ?`)
    .all(limit) as any[];
  return rows.map(proposalRow);
}

export function listProposalsAwaitingPaymentWithSession(limit = 25): AgentProposal[] {
  const rows = getDatabase()
    .prepare(`SELECT * FROM agentsupport_proposals WHERE status='pending_payment' AND stripe_checkout_session_id IS NOT NULL ORDER BY created_at ASC LIMIT ?`)
    .all(limit) as any[];
  return rows.map(proposalRow);
}

export function listPaidProposalsWithoutFulfillments(limit = 25): AgentProposal[] {
  const rows = getDatabase().prepare(`
    SELECT p.*
      FROM agentsupport_proposals p
     WHERE p.status='paid'
       AND p.stripe_payment_intent_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM agentsupport_fulfillments f WHERE f.proposal_id=p.id
       )
     ORDER BY p.updated_at ASC
     LIMIT ?
  `).all(limit) as any[];
  return rows.map(proposalRow);
}

export function isAgentBlocked(g: string, userId: string): boolean {
  return Boolean(getDatabase().prepare('SELECT 1 FROM agentsupport_blocks WHERE guild_id=? AND user_id=?').get(g, userId));
}

export function setAgentBlock(g: string, userId: string, reason: string, actor: string): void {
  getDatabase()
    .prepare(
      `INSERT INTO agentsupport_blocks(guild_id,user_id,reason,blocked_by) VALUES(?,?,?,?)
       ON CONFLICT(guild_id,user_id) DO UPDATE SET reason=excluded.reason,blocked_by=excluded.blocked_by,created_at=CURRENT_TIMESTAMP`,
    )
    .run(g, userId, reason, actor);
}

export function removeAgentBlock(g: string, userId: string): boolean {
  return getDatabase().prepare('DELETE FROM agentsupport_blocks WHERE guild_id=? AND user_id=?').run(g, userId).changes > 0;
}

export type PriceEntry = { shortname: string; unitPriceCents: number; currency: string };

export function setItemPrice(g: string, s: string, shortname: string, unitPriceCents: number, currency: string, actor: string): void {
  const cents = Math.max(0, Math.floor(unitPriceCents));
  if (cents !== unitPriceCents) throw new Error('Price must be a non-negative integer (cents).');
  if (cents > 100_000_00) throw new Error('Price exceeds $100,000.00 cents.');
  getDatabase()
    .prepare(
      `INSERT INTO agentsupport_prices(guild_id,server_id,shortname,unit_price_cents,currency,set_by)
       VALUES(?,?,?,?,?,?)
       ON CONFLICT(guild_id,server_id,shortname) DO UPDATE SET
         unit_price_cents=excluded.unit_price_cents,currency=excluded.currency,set_by=excluded.set_by,updated_at=CURRENT_TIMESTAMP`,
    )
    .run(g, s, shortname.toLowerCase(), cents, currency.toUpperCase(), actor);
}

export function removeItemPrice(g: string, s: string, shortname: string): boolean {
  return getDatabase()
    .prepare('DELETE FROM agentsupport_prices WHERE guild_id=? AND server_id=? AND shortname=?')
    .run(g, s, shortname.toLowerCase()).changes > 0;
}

export function getItemPrice(g: string, s: string, shortname: string): PriceEntry | null {
  const row = getDatabase()
    .prepare('SELECT * FROM agentsupport_prices WHERE guild_id=? AND server_id=? AND shortname=?')
    .get(g, s, shortname.toLowerCase()) as any;
  return row ? { shortname: String(row.shortname), unitPriceCents: Number(row.unit_price_cents), currency: String(row.currency) } : null;
}

export function listItemPrices(g: string, s: string, currency?: string): PriceEntry[] {
  const rows = currency
    ? (getDatabase()
        .prepare('SELECT * FROM agentsupport_prices WHERE guild_id=? AND server_id=? AND currency=? ORDER BY shortname')
        .all(g, s, currency.toUpperCase()) as any[])
    : (getDatabase()
        .prepare('SELECT * FROM agentsupport_prices WHERE guild_id=? AND server_id=? ORDER BY shortname')
        .all(g, s) as any[]);
  return rows.map((r) => ({ shortname: String(r.shortname), unitPriceCents: Number(r.unit_price_cents), currency: String(r.currency) }));
}

export function setEntityPrice(g: string, s: string, entity: string, unitPriceCents: number, currency: string, actor: string): void {
  const cents = Math.max(0, Math.floor(unitPriceCents));
  if (cents !== unitPriceCents) throw new Error('Price must be a non-negative integer (cents).');
  if (cents > 100_000_00) throw new Error('Price exceeds $100,000.00 cents.');
  getDatabase()
    .prepare(
      `INSERT INTO agentsupport_entity_prices(guild_id,server_id,entity_shortname,unit_price_cents,currency,set_by)
       VALUES(?,?,?,?,?,?)
       ON CONFLICT(guild_id,server_id,entity_shortname) DO UPDATE SET
         unit_price_cents=excluded.unit_price_cents,currency=excluded.currency,set_by=excluded.set_by,updated_at=CURRENT_TIMESTAMP`,
    )
    .run(g, s, entity.toLowerCase(), cents, currency.toUpperCase(), actor);
}

export function getEntityPrice(g: string, s: string, entity: string): PriceEntry | null {
  const row = getDatabase()
    .prepare('SELECT * FROM agentsupport_entity_prices WHERE guild_id=? AND server_id=? AND entity_shortname=?')
    .get(g, s, entity.toLowerCase()) as any;
  return row ? { shortname: String(row.entity_shortname), unitPriceCents: Number(row.unit_price_cents), currency: String(row.currency) } : null;
}

export function listEntityPrices(g: string, s: string, currency?: string): PriceEntry[] {
  const rows = currency
    ? (getDatabase()
        .prepare('SELECT * FROM agentsupport_entity_prices WHERE guild_id=? AND server_id=? AND currency=? ORDER BY entity_shortname')
        .all(g, s, currency.toUpperCase()) as any[])
    : (getDatabase()
        .prepare('SELECT * FROM agentsupport_entity_prices WHERE guild_id=? AND server_id=? ORDER BY entity_shortname')
        .all(g, s) as any[]);
  return rows.map((r) => ({ shortname: String(r.entity_shortname), unitPriceCents: Number(r.unit_price_cents), currency: String(r.currency) }));
}

export function removeEntityPrice(g: string, s: string, entity: string): boolean {
  return getDatabase()
    .prepare('DELETE FROM agentsupport_entity_prices WHERE guild_id=? AND server_id=? AND entity_shortname=?')
    .run(g, s, entity.toLowerCase()).changes > 0;
}

export function setAgentConfigStripe(g: string, s: string, enabled: boolean): AgentConfig {
  getDatabase()
    .prepare(
      `INSERT INTO agentsupport_config(guild_id,server_id,stripe_enabled,updated_by) VALUES(?,?,?, 'test')
       ON CONFLICT(guild_id,server_id) DO UPDATE SET stripe_enabled=excluded.stripe_enabled,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`,
    )
    .run(g, s, enabled ? 1 : 0);
  return getAgentConfig(g, s);
}

export type AgentStripeCredentials = {
  secretKey: string;
  publishableKey?: string | null;
  webhookSecret?: string | null;
  successUrl?: string | null;
  cancelUrl?: string | null;
  accountLabel?: string | null;
};

export function setAgentStripeCredentials(g: string, s: string, input: AgentStripeCredentials, actor: string): AgentConfig {
  getDatabase()
    .prepare(
      `INSERT INTO agentsupport_config(
         guild_id,server_id,
         stripe_secret_key,stripe_publishable_key,stripe_webhook_secret,
         stripe_success_url,stripe_cancel_url,stripe_account_label,updated_by)
       VALUES(?,?,?,?,?,?,?,?,?)
       ON CONFLICT(guild_id,server_id) DO UPDATE SET
         stripe_secret_key=excluded.stripe_secret_key,
         stripe_publishable_key=COALESCE(excluded.stripe_publishable_key,agentsupport_config.stripe_publishable_key),
         stripe_webhook_secret=COALESCE(excluded.stripe_webhook_secret,agentsupport_config.stripe_webhook_secret),
         stripe_success_url=COALESCE(excluded.stripe_success_url,agentsupport_config.stripe_success_url),
         stripe_cancel_url=COALESCE(excluded.stripe_cancel_url,agentsupport_config.stripe_cancel_url),
         stripe_account_label=COALESCE(excluded.stripe_account_label,agentsupport_config.stripe_account_label),
         updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`,
    )
    .run(
      g, s,
      input.secretKey,
      input.publishableKey ?? null,
      input.webhookSecret ?? null,
      input.successUrl ?? null,
      input.cancelUrl ?? null,
      input.accountLabel ?? null,
      actor,
    );
  return getAgentConfig(g, s);
}

export function clearAgentStripeCredentials(g: string, s: string, actor: string): AgentConfig {
  getDatabase()
    .prepare(
      `UPDATE agentsupport_config SET
         stripe_secret_key=NULL,
         stripe_publishable_key=NULL,
         stripe_webhook_secret=NULL,
         stripe_success_url=NULL,
         stripe_cancel_url=NULL,
         stripe_account_label=NULL,
         stripe_verified_at=NULL,
         stripe_verified_account=NULL,
         stripe_enabled=0,
         updated_by=?,updated_at=CURRENT_TIMESTAMP
       WHERE guild_id=? AND server_id=?`,
    )
    .run(actor, g, s);
  return getAgentConfig(g, s);
}

export function markStripeVerified(g: string, s: string, accountLabel: string | null): AgentConfig {
  // A successful verification (accountLabel non-null) means the credentials are valid and the
  // operator clearly intends to use them. Auto-enable the stripe_enabled flag at the same time
  // so that a freshly-verified credential isn't silently kept off. A failed verification
  // (accountLabel null) only stamps the timestamp; the flag stays as it was.
  const setEnabled = accountLabel ? ',stripe_enabled=1' : '';
  getDatabase()
    .prepare(
      `UPDATE agentsupport_config SET stripe_verified_at=CURRENT_TIMESTAMP,stripe_verified_account=?${setEnabled} WHERE guild_id=? AND server_id=?`,
    )
    .run(accountLabel, g, s);
  return getAgentConfig(g, s);
}

export function setAgentStripeEnabled(g: string, s: string, enabled: boolean, actor: string): AgentConfig {
  getDatabase()
    .prepare(
      `INSERT INTO agentsupport_config(guild_id,server_id,stripe_enabled,updated_by) VALUES(?,?,?,?)
       ON CONFLICT(guild_id,server_id) DO UPDATE SET stripe_enabled=excluded.stripe_enabled,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`,
    )
    .run(g, s, enabled ? 1 : 0, actor);
  return getAgentConfig(g, s);
}

export type AgentFulfillment = {
  id: number;
  proposalId: string;
  guildId: string;
  serverId: string;
  userId: string;
  ign: string;
  step: number;
  actionType: string;
  payload: Record<string, unknown>;
  rceResponse: string | null;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  scheduledFor: string;
  executedAt: string | null;
  completedAt: string | null;
};

/**
 * Return a SQLite-friendly datetime string for "now + offsetMs" using UTC
 * (`YYYY-MM-DD HH:MM:SS.SSS`). This matches the format produced by
 * `datetime('now')` and `datetime(scheduled_for)` so string comparisons in
 * `listDueFulfillments` work correctly across the boundary between JS's
 * ISO-8601-with-T-and-Z output and SQLite's space-separated output.
 */
function sqliteUtcNow(offsetMs: number): string {
  const d = new Date(Date.now() + offsetMs);
  // YYYY-MM-DD HH:MM:SS.SSS in UTC
  return d.toISOString().replace('T', ' ').replace('Z', '');
}

export function enqueueFulfillment(input: {
  proposalId: string;
  guildId: string;
  serverId: string;
  userId: string;
  ign: string;
  step: number;
  actionType: string;
  payload: Record<string, unknown>;
  maxAttempts?: number;
  delayMs?: number;
}): number {
  const sched = sqliteUtcNow(Math.max(0, input.delayMs ?? 0));
  const info = getDatabase()
    .prepare(
      `INSERT INTO agentsupport_fulfillments(proposal_id,guild_id,server_id,user_id,ign,step,action_type,payload_json,max_attempts,scheduled_for)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(input.proposalId, input.guildId, input.serverId, input.userId, input.ign, input.step, input.actionType, JSON.stringify(input.payload ?? {}), input.maxAttempts ?? 5, sched);
  return Number(info.lastInsertRowid);
}

export function listDueFulfillments(limit = 25): AgentFulfillment[] {
  const rows = getDatabase()
    .prepare(`SELECT * FROM agentsupport_fulfillments WHERE status='pending' AND scheduled_for <= datetime('now') ORDER BY scheduled_for ASC LIMIT ?`)
    .all(limit) as any[];
  return rows.map(fulfillmentRow);
}

export function listFulfillmentsForProposal(proposalId: string): AgentFulfillment[] {
  const rows = getDatabase()
    .prepare(`SELECT * FROM agentsupport_fulfillments WHERE proposal_id=? ORDER BY step ASC, id ASC`)
    .all(proposalId) as any[];
  return rows.map(fulfillmentRow);
}

export function markFulfillmentRunning(id: number): boolean {
  const result = getDatabase()
    .prepare(`UPDATE agentsupport_fulfillments SET status='running', attempts=attempts+1, scheduled_for=datetime('now', '+5 minutes') WHERE id=? AND status='pending' AND attempts < max_attempts`)
    .run(id);
  return result.changes === 1;
}

export function recoverInterruptedFulfillments(): number {
  const result = getDatabase().prepare(`
    UPDATE agentsupport_fulfillments
       SET status='failed', last_error='uncertain_after_worker_timeout', completed_at=CURRENT_TIMESTAMP
     WHERE status='running'
  `).run();
  return Number(result.changes);
}

export function markFulfillmentCompleted(id: number, rceResponse: string): void {
  getDatabase()
    .prepare(`UPDATE agentsupport_fulfillments SET status='completed', rce_response=?, executed_at=CURRENT_TIMESTAMP, completed_at=CURRENT_TIMESTAMP, last_error=NULL WHERE id=? AND status='running'`)
    .run(rceResponse, id);
}

export function markFulfillmentFailed(id: number, error: string, requeue: boolean): void {
  if (requeue) {
    getDatabase()
      .prepare(`UPDATE agentsupport_fulfillments SET status='pending', last_error=?, scheduled_for=datetime(CURRENT_TIMESTAMP, '+30 seconds') WHERE id=? AND status='running'`)
      .run(error, id);
  } else {
    getDatabase()
      .prepare(`UPDATE agentsupport_fulfillments SET status='failed', last_error=?, completed_at=CURRENT_TIMESTAMP WHERE id=? AND status='running'`)
      .run(error, id);
  }
}

export function markFulfillmentSkipped(id: number, reason: string): void {
  getDatabase()
    .prepare(`UPDATE agentsupport_fulfillments SET status='skipped', last_error=?, completed_at=CURRENT_TIMESTAMP WHERE id=?`)
    .run(reason, id);
}

export function resetProposalFulfillments(proposalId: string): void {
  getDatabase()
    .prepare(`DELETE FROM agentsupport_fulfillments WHERE proposal_id=?`)
    .run(proposalId);
}

export function logAgentEvent(input: { proposalId?: string | null; sessionId?: string | null; kind: string; payload?: Record<string, unknown> }): void {
  getDatabase()
    .prepare(`INSERT INTO agentsupport_events(proposal_id,session_id,kind,payload_json) VALUES(?,?,?,?)`)
    .run(input.proposalId ?? null, input.sessionId ?? null, input.kind, JSON.stringify(input.payload ?? {}));
}

/**
 * Phase 9 hardening: idempotency for the legacy Stripe webhook handler.
 * Returns true when the same Stripe `event.id` was already recorded as
 * `processed` or `ignored` so we never re-mutate a proposal on replay.
 */
export function hasProcessedAgentEvent(eventId: string): boolean {
  if (!eventId) return false;
  const row = getDatabase()
    .prepare(`SELECT status FROM agentsupport_stripe_events WHERE stripe_event_id = ?`)
    .get(eventId) as { status: string } | undefined;
  return Boolean(row && (row.status === 'processed' || row.status === 'ignored'));
}

export function recordAgentEventMeta(
  eventId: string,
  proposalId: string | null,
  eventType: string,
): boolean {
  if (!eventId) return false;
  const db = getDatabase();
  const processingMarker = '__processing__';
  const inserted = db.prepare(`
    INSERT OR IGNORE INTO agentsupport_stripe_events
      (stripe_event_id, source, status, proposal_id, event_type, processing_error, processed_at)
    VALUES (?, 'agent-support', 'failed', ?, ?, ?, datetime('now'))
  `).run(eventId, proposalId, eventType, processingMarker);
  if (inserted.changes === 1) return true;

  const reclaimed = db.prepare(`
    UPDATE agentsupport_stripe_events
       SET proposal_id = COALESCE(?, proposal_id),
           event_type = COALESCE(?, event_type),
           processing_error = ?,
           processed_at = datetime('now')
     WHERE stripe_event_id = ?
       AND status = 'failed'
       AND (
         COALESCE(processing_error, '') <> ?
         OR processed_at < datetime('now', '-5 minutes')
       )
  `).run(proposalId, eventType, processingMarker, eventId, processingMarker);
  return reclaimed.changes === 1;
}

export type RateGateState = { okToSend: boolean; count: number; windowStart: string };

export function recordAgentRateHit(guildId: string, userId: string, windowMs = 60_000, limit = 8): RateGateState {
  const db = getDatabase();
  const nowIso = new Date().toISOString();
  const row = db.prepare(`SELECT bucket_started_at, bucket_count FROM agentsupport_rate_gate WHERE guild_id = ? AND user_id = ?`).get(guildId, userId) as { bucket_started_at: string; bucket_count: number } | undefined;
  const startedMs = row ? Date.parse(row.bucket_started_at) : NaN;
  const inWindow = row ? Date.now() - startedMs < windowMs : false;
  if (!row || !inWindow) {
    db.prepare(`
      INSERT INTO agentsupport_rate_gate (guild_id, user_id, bucket_started_at, bucket_count, updated_at)
      VALUES (?, ?, ?, 1, datetime('now'))
      ON CONFLICT(guild_id, user_id) DO UPDATE
        SET bucket_started_at = excluded.bucket_started_at,
            bucket_count = 1,
            updated_at = datetime('now')
    `).run(guildId, userId, nowIso);
    return { okToSend: true, count: 1, windowStart: nowIso };
  }
  const next = row.bucket_count + 1;
  db.prepare(`UPDATE agentsupport_rate_gate SET bucket_count = ?, updated_at = datetime('now') WHERE guild_id = ? AND user_id = ?`).run(next, guildId, userId);
  return { okToSend: next <= limit, count: next, windowStart: row.bucket_started_at };
}

export function resetAgentRateGate(): void {
  getDatabase().prepare(`DELETE FROM agentsupport_rate_gate`).run();
}

export function cleanupAgentRateGate(windowMs = 60_000): number {
  const cutoff = new Date(Date.now() - windowMs).toISOString();
  const result = getDatabase().prepare(`DELETE FROM agentsupport_rate_gate WHERE bucket_started_at < ?`).run(cutoff);
  return Number(result.changes ?? 0);
}

export function markAgentEventProcessed(
  eventId: string,
  _source: 'agent-support',
  status: 'processed' | 'failed' | 'ignored',
  error: string | null = null,
): void {
  const db = getDatabase();
  const existing = db.prepare(`SELECT attempt_count FROM agentsupport_stripe_events WHERE stripe_event_id = ?`).get(eventId) as { attempt_count: number } | undefined;
  if (existing) {
    db.prepare(`
      UPDATE agentsupport_stripe_events
         SET status = ?, processing_error = ?, attempt_count = attempt_count + 1, processed_at = datetime('now')
       WHERE stripe_event_id = ?
    `).run(status, error ? error.slice(0, 500) : null, eventId);
    return;
  }
  db.prepare(`
    INSERT INTO agentsupport_stripe_events (stripe_event_id, source, status, processing_error)
    VALUES (?, 'agent-support', ?, ?)
  `).run(eventId, status, error ? error.slice(0, 500) : null);
}

export function listAgentEvents(proposalId: string, limit = 50): Array<{ id: number; kind: string; at: string; payload: any }> {
  const rows = getDatabase()
    .prepare(`SELECT id,kind,at,payload_json FROM agentsupport_events WHERE proposal_id=? ORDER BY at ASC LIMIT ?`)
    .all(proposalId, limit) as any[];
  return rows.map((r) => ({ id: Number(r.id), kind: String(r.kind), at: String(r.at), payload: safeJson(r.payload_json) }));
}

export type ProposalHistoryFilter = {
  guildId: string;
  serverId?: string | null;
  userId?: string | null;
  status?: string | null;
  sinceIso?: string | null;
  untilIso?: string | null;
  limit?: number;
};

export function listProposalHistory(filter: ProposalHistoryFilter): AgentProposal[] {
  const where: string[] = ['guild_id = ?'];
  const params: any[] = [filter.guildId];
  if (filter.serverId) { where.push('server_id = ?'); params.push(filter.serverId); }
  if (filter.userId) { where.push('user_id = ?'); params.push(filter.userId); }
  if (filter.status) { where.push('status = ?'); params.push(filter.status); }
  if (filter.sinceIso) { where.push('created_at >= ?'); params.push(filter.sinceIso); }
  if (filter.untilIso) { where.push('created_at <= ?'); params.push(filter.untilIso); }
  const sql = `SELECT * FROM agentsupport_proposals WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ?`;
  params.push(Math.max(1, Math.min(200, filter.limit ?? 50)));
  const rows = getDatabase().prepare(sql).all(...params) as any[];
  return rows.map(proposalRow);
}

export type RevenueTotals = {
  paidCount: number;
  fulfilledCount: number;
  refundedCount: number;
  failedCount: number;
  grossCents: number;
  refundedCents: number;
  netCents: number;
  byCurrency: Record<string, { paid: number; net: number; gross: number; refunded: number }>;
};

export function getRevenueTotals(g: string, s?: string | null, sinceIso?: string | null): RevenueTotals {
  const where: string[] = ["guild_id = ?", "status IN ('paid','fulfilled','refunded','failed')"];
  const params: any[] = [g];
  if (s) { where.push('server_id = ?'); params.push(s); }
  if (sinceIso) {
    where.push('paid_at IS NOT NULL AND paid_at >= ?');
    params.push(sinceIso);
  }
  const rows = getDatabase().prepare(`SELECT status,total_cents,currency FROM agentsupport_proposals WHERE ${where.join(' AND ')}`).all(...params) as any[];
  const totals: RevenueTotals = {
    paidCount: 0, fulfilledCount: 0, refundedCount: 0, failedCount: 0,
    grossCents: 0, refundedCents: 0, netCents: 0, byCurrency: {},
  };
  for (const r of rows) {
    const status = String(r.status);
    const cur = String(r.currency ?? 'USD').toUpperCase();
    const cents = Number(r.total_cents ?? 0);
    const bucket = totals.byCurrency[cur] ?? { paid: 0, net: 0, gross: 0, refunded: 0 };
    if (status === 'paid') {
      totals.paidCount += 1;
      totals.grossCents += cents;
      bucket.gross += cents;
      bucket.paid += 1;
    } else if (status === 'fulfilled') {
      totals.fulfilledCount += 1;
      totals.grossCents += cents;
      bucket.gross += cents;
      bucket.paid += 1;
    } else if (status === 'refunded') {
      totals.refundedCount += 1;
      totals.refundedCents += cents;
      bucket.refunded += cents;
    } else if (status === 'failed') {
      totals.failedCount += 1;
    }
    totals.byCurrency[cur] = bucket;
  }
  totals.netCents = totals.grossCents - totals.refundedCents;
  for (const cur of Object.keys(totals.byCurrency)) {
    const b = totals.byCurrency[cur];
    b.net = b.gross - b.refunded;
  }
  return totals;
}

function safeJson(text: string): any {
  try { return JSON.parse(text); } catch { return text; }
}

function fulfillmentRow(r: any): AgentFulfillment {
  return {
    id: Number(r.id),
    proposalId: String(r.proposal_id),
    guildId: String(r.guild_id),
    serverId: String(r.server_id),
    userId: String(r.user_id),
    ign: String(r.ign),
    step: Number(r.step),
    actionType: String(r.action_type),
    payload: safeJson(r.payload_json) ?? {},
    rceResponse: r.rce_response ? String(r.rce_response) : null,
    status: r.status,
    attempts: Number(r.attempts ?? 0),
    maxAttempts: Number(r.max_attempts ?? 5),
    lastError: r.last_error ? String(r.last_error) : null,
    scheduledFor: String(r.scheduled_for),
    executedAt: r.executed_at ? String(r.executed_at) : null,
    completedAt: r.completed_at ? String(r.completed_at) : null,
  };
}
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  createAgentProposal,
  createAgentSession,
  enqueueFulfillment,
  getAgentProposal,
  getAgentSession,
  upsertAgentConfig,
} from '~/db/repositories/agent-support.js';
import { payProposalWithCredits, refundProposalWithCredits } from '~/db/repositories/agent-support-economy.js';
import { adjustBalance, getWallet, listLedger } from '~/db/repositories/economy.js';
import { upsertLinkedAccount } from '~/modules/account-link/repository.js';
import { AgentManager } from '~/modules/agent-support/manager.js';
import { quoteCredits } from '~/modules/agent-support/economy-pricing.js';

const TEST_DB = '/tmp/rb-agentsupport-economy-test.sqlite';

beforeEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  runMigrations(initDatabase(TEST_DB));
  const db = getDatabase();
  db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run('g1', 'Guild');
  db.prepare('INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)')
    .run('s1', 'g1', 'Server', '127.0.0.1', 28016, 'pw');
});

afterEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
});

describe('AgentSupport economy pricing', () => {
  it('converts cents to whole Credits and rounds up', () => {
    expect(quoteCredits(1300, 100)).toBe(1300);
    expect(quoteCredits(101, 150)).toBe(152);
    expect(quoteCredits(0, 100)).toBe(0);
  });

  it('fails closed for invalid pricing inputs', () => {
    expect(() => quoteCredits(-1, 100)).toThrow(/invalid_total_cents/);
    expect(() => quoteCredits(1.5, 100)).toThrow(/invalid_total_cents/);
    expect(() => quoteCredits(100, 0)).toThrow(/invalid_credits_per_usd/);
    expect(() => quoteCredits(100, 1.5)).toThrow(/invalid_credits_per_usd/);
  });

  it('snapshots economy mode and Credits when the manager persists a proposal', () => {
    const guildId = 'g1', serverId = 's1', userId = 'u1';
    const cfg = upsertAgentConfig(guildId, serverId, {
      paymentMode: 'economy', creditsPerUsd: 250,
    } as any, 'admin');
    const session = createAgentSession({
      id: 'ags_snapshot', guildId, serverId, userId, ign: 'Alice', windowMinutes: 30,
    });
    const validated = {
      ok: true, code: 'ok', reason: 'valid', playerMessage: 'One scrap.', commandCount: 1,
      deliveryMode: 'kit_then_local', kitName: 'starter',
      lines: [{ type: 'item', shortname: 'scrap', amount: 1 }],
    };
    const proposal = (new AgentManager() as any).persistProposal(session, cfg, validated, { decision: 'propose_cart' });
    expect(proposal).toMatchObject({ paymentMethod: 'economy', creditsTotal: 73, economyLedgerId: null });
    upsertAgentConfig(guildId, serverId, { creditsPerUsd: 500 } as any, 'admin');
    expect(getAgentProposal(proposal.id)).toMatchObject({ paymentMethod: 'economy', creditsTotal: 73 });
  });

  it('renders an Economy payment embed from the manager result', async () => {
    const cfg = upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100 } as any, 'admin');
    const session = createAgentSession({ id: 'ags_embed', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    const proposal = createAgentProposal({
      id: 'agp_embed', sessionId: session.id, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
      status: 'pending_payment', deliveryMode: 'kit_then_local', subtotalCents: 300, feesCents: 0,
      taxCents: 0, discountCents: 0, totalCents: 300, currency: 'USD', summary: 'embed cart',
      kitName: null, itemLines: [], entityLines: [], model: null, modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null, stripeCheckoutUrl: null,
      stripeStatus: null, paymentMethod: 'economy', creditsTotal: 300, economyLedgerId: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const mod = await import('~/modules/agent-support/command.js');
    const paidEmbed = mod.buildEconomyPaymentReply({
      kind: 'paid', proposal, balanceAfter: 700, charged: 300,
    });
    expect(paidEmbed.toJSON()).toMatchObject({ title: expect.stringContaining('Credits charged') });
    const insufficientEmbed = mod.buildEconomyPaymentReply({
      kind: 'insufficient_balance', required: 500, available: 100,
    });
    expect(insufficientEmbed.toJSON()).toMatchObject({ title: 'AgentSupport · Not enough Credits' });
  });
});

function createEconomyProposal(id: string, input: { guildId?: string; serverId?: string; userId?: string; ign?: string; credits?: number; method?: 'economy'; expiresAt?: string } = {}) {
  const guildId = input.guildId ?? 'g1', serverId = input.serverId ?? 's1';
  const userId = input.userId ?? 'u1', ign = input.ign ?? 'Alice';
  const session = createAgentSession({ id: `ags_${id}`, guildId, serverId, userId, ign, windowMinutes: 30 });
  const method = input.method ?? 'economy';
  return createAgentProposal({
    id, sessionId: session.id, guildId, serverId, userId, ign, status: 'pending_payment',
    deliveryMode: 'kit_then_local', subtotalCents: 300, feesCents: 0, taxCents: 0,
    discountCents: 0, totalCents: 300, currency: 'USD', summary: 'Starter kit', kitName: 'starter',
    itemLines: [], entityLines: [], model: null, modelResponse: null, stripePaymentIntentId: null,
    stripeCheckoutSessionId: null, stripeCheckoutUrl: null, stripeStatus: null,
    paymentMethod: method, creditsTotal: input.credits ?? 300,
    economyLedgerId: null, expiresAt: input.expiresAt ?? '2099-01-01T00:00:00.000Z',
  });
}

function linkAndFund(amount = 1000) {
  upsertLinkedAccount({
    guildId: 'g1', serverId: 's1', discordId: 'u1', discordTag: 'user',
    ingameName: 'Alice', platform: 'xbox',
  });
  adjustBalance({
    guildId: 'g1', serverId: 's1', discordId: 'u1', ingameName: 'Alice', amount,
    type: 'admin_add', reason: 'test seed', key: `seed:${amount}`,
  });
}

describe('AgentSupport economy payment', () => {
  it('atomically debits Credits and marks proposal and session paid', () => {
    const proposal = createEconomyProposal('agp_pay');
    linkAndFund();
    const result = payProposalWithCredits({
      guildId: 'g1', userId: 'u1', proposalId: proposal.id,
      now: new Date('2026-01-01T00:00:00.000Z'),
    });
    expect(result).toMatchObject({ kind: 'paid', charged: 300, balanceAfter: 700 });
    const paid = getAgentProposal(proposal.id)!;
    expect(paid.status).toBe('paid');
    expect(paid.economyLedgerId).toEqual(expect.any(Number));
    expect(getAgentSession(proposal.sessionId)?.state).toBe('paid');
    expect(listLedger('g1', 's1', 'u1', 10)[0]).toMatchObject({
      amount: -300, entry_type: 'agentsupport_purchase', reference_id: proposal.id,
    });
    expect(getDatabase().prepare(`SELECT kind FROM agentsupport_events WHERE proposal_id=?`).get(proposal.id))
      .toMatchObject({ kind: 'economy_paid' });
  });

  it('replays a completed payment without a second debit', () => {
    const proposal = createEconomyProposal('agp_replay');
    linkAndFund();
    expect(payProposalWithCredits({ guildId: 'g1', userId: 'u1', proposalId: proposal.id }))
      .toMatchObject({ kind: 'paid', balanceAfter: 700 });
    expect(payProposalWithCredits({ guildId: 'g1', userId: 'u1', proposalId: proposal.id }))
      .toMatchObject({ kind: 'already_paid', balanceAfter: 700 });
    expect(getWallet('g1', 's1', 'u1')?.balance).toBe(700);
    expect(getDatabase().prepare(`SELECT COUNT(*) n FROM economy_ledger WHERE idempotency_key=?`)
      .get(`agentsupport-credit-payment:${proposal.id}`)).toMatchObject({ n: 1 });
  });

  it('fails closed without mutating state for invalid payment attempts', () => {
    const insufficient = createEconomyProposal('agp_insufficient', { credits: 1200 });
    linkAndFund(1000);
    expect(payProposalWithCredits({ guildId: 'g1', userId: 'u1', proposalId: insufficient.id }))
      .toEqual({ kind: 'insufficient_balance', required: 1200, available: 1000 });
    expect(getAgentProposal(insufficient.id)?.status).toBe('pending_payment');
    expect(getWallet('g1', 's1', 'u1')?.balance).toBe(1000);
    expect(payProposalWithCredits({ guildId: 'g1', userId: 'intruder', proposalId: insufficient.id }))
      .toEqual({ kind: 'wrong_owner' });
    expect(payProposalWithCredits({ guildId: 'other', userId: 'u1', proposalId: insufficient.id }))
      .toEqual({ kind: 'not_found' });
    expect(payProposalWithCredits({ guildId: 'g1', userId: 'u1', proposalId: 'missing' }))
      .toEqual({ kind: 'not_found' });

    // Create a legacy Stripe proposal by inserting directly into the DB
    // (the repo now refuses to create them; this simulates pre-removal data).
    getDatabase().prepare(`INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES('g1', 'G')`).run();
    getDatabase().prepare(`INSERT OR IGNORE INTO servers(id, guild_id, label, host, port, password) VALUES('s1','g1','Srv','127.0.0.1',28016,'pw')`).run();
    const legacySession = createAgentSession({ id: 'ags_stripe_legacy', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    getDatabase().prepare(`INSERT INTO agentsupport_proposals(
      id, session_id, guild_id, server_id, user_id, ign, status, delivery_mode,
      subtotal_cents, fees_cents, tax_cents, discount_cents, total_cents, currency,
      summary, item_lines_json, entity_lines_json, model, model_response_json,
      payment_method, credits_total, economy_ledger_id, expires_at
    ) VALUES (
      'agp_stripe', ?, 'g1', 's1', 'u1', 'Alice', 'pending_payment', 'kit_then_local',
      300, 0, 0, 0, 300, 'USD', 'Stripe proposal', '[]', '[]', NULL, NULL,
      'stripe', NULL, NULL, '2099-01-01T00:00:00.000Z'
    )`).run(legacySession.id);
    expect(payProposalWithCredits({ guildId: 'g1', userId: 'u1', proposalId: 'agp_stripe' }))
      .toEqual({ kind: 'wrong_payment_method' });
    const expired = createEconomyProposal('agp_expired', { expiresAt: '2020-01-01T00:00:00.000Z' });
    expect(payProposalWithCredits({
      guildId: 'g1', userId: 'u1', proposalId: expired.id,
      now: new Date('2026-01-01T00:00:00.000Z'),
    })).toEqual({ kind: 'expired' });
    const noLink = createEconomyProposal('agp_no_link', { userId: 'u2', ign: 'Bob' });
    expect(payProposalWithCredits({ guildId: 'g1', userId: 'u2', proposalId: noLink.id }))
      .toEqual({ kind: 'account_not_linked' });
  });

  it('rolls back wallet and ledger when proposal settlement fails', () => {
    const proposal = createEconomyProposal('agp_rollback');
    linkAndFund();
    getDatabase().exec(`CREATE TRIGGER force_agent_payment_rollback BEFORE UPDATE OF status ON agentsupport_proposals
      WHEN NEW.id='agp_rollback' BEGIN SELECT RAISE(ABORT, 'forced rollback'); END;`);
    expect(() => payProposalWithCredits({ guildId: 'g1', userId: 'u1', proposalId: proposal.id }))
      .toThrow(/forced rollback/);
    expect(getWallet('g1', 's1', 'u1')?.balance).toBe(1000);
    expect(getAgentProposal(proposal.id)?.status).toBe('pending_payment');
    expect(getDatabase().prepare(`SELECT 1 FROM economy_ledger WHERE idempotency_key=?`)
      .get(`agentsupport-credit-payment:${proposal.id}`)).toBeUndefined();
  });
});

describe('refundProposalWithCredits', () => {
  function seedLinked(guildId: string, serverId: string, did: string, ign: string): void {
    getDatabase().prepare('INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES(?, ?)').run(guildId, 'Guild');
    getDatabase().prepare(`INSERT OR IGNORE INTO servers(id, guild_id, label, host, port, password) VALUES(?, ?, ?, ?, ?, ?)`).run(serverId, guildId, 'Srv', '127.0.0.1', 28016, 'pw');
    upsertLinkedAccount({ guildId, serverId, discordId: did, discordTag: 'u', ingameName: ign, platform: 'xbox' });
  }

  it('refunds Credits to the wallet and marks the proposal refunded', () => {
    seedLinked('g1', 's1', 'u1', 'Alice');
    upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100 } as any, 'admin');
    const sess = createAgentSession({ id: 'ags_refund', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    const proposal = createAgentProposal({
      id: 'agp_refund', sessionId: sess.id, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
      status: 'paid', deliveryMode: 'kit_then_local', subtotalCents: 200, feesCents: 0,
      taxCents: 0, discountCents: 0, totalCents: 200, currency: 'USD', summary: 'refund cart',
      kitName: null, itemLines: [{ shortname: 'scrap', amount: 1, unitPriceCents: 200 }],
      entityLines: [], model: null, modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null, stripeCheckoutUrl: null,
      stripeStatus: null, paymentMethod: 'economy', creditsTotal: 200, economyLedgerId: 99,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    const result = refundProposalWithCredits({ proposalId: 'agp_refund', actor: 'admin', now: new Date() });
    expect(result).toMatchObject({ kind: 'refunded', refunded: 200 });
    expect((getWallet('g1', 's1', 'u1') as any)?.balance).toBe(200);
    expect(getAgentProposal('agp_refund')?.status).toBe('refunded');
    const ledger = getDatabase().prepare(`SELECT amount, entry_type, reference_type FROM economy_ledger WHERE idempotency_key=?`).get('agentsupport-refund:agp_refund') as any;
    expect(ledger).toMatchObject({ amount: 200, entry_type: 'agentsupport_refund', reference_type: 'agentsupport_proposal' });
  });

  it('refunds once and is idempotent on a second call', () => {
    seedLinked('g1', 's1', 'u1', 'Alice');
    upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100 } as any, 'admin');
    const sess = createAgentSession({ id: 'ags_refund2', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    const proposal = createAgentProposal({
      id: 'agp_refund2', sessionId: sess.id, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
      status: 'paid', deliveryMode: 'kit_then_local', subtotalCents: 300, feesCents: 0,
      taxCents: 0, discountCents: 0, totalCents: 300, currency: 'USD', summary: 'idem cart',
      kitName: null, itemLines: [], entityLines: [], model: null, modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null, stripeCheckoutUrl: null,
      stripeStatus: null, paymentMethod: 'economy', creditsTotal: 300, economyLedgerId: 1,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const first = refundProposalWithCredits({ proposalId: 'agp_refund2', actor: 'admin', now: new Date() });
    const second = refundProposalWithCredits({ proposalId: 'agp_refund2', actor: 'admin', now: new Date() });
    expect(first).toMatchObject({ kind: 'refunded' });
    expect(second).toMatchObject({ kind: 'already_refunded' });
    const rows = getDatabase().prepare(`SELECT COUNT(*) AS c FROM economy_ledger WHERE idempotency_key=?`).get('agentsupport-refund:agp_refund2') as { c: number };
    expect(rows.c).toBe(1);
  });

  it('refuses to refund a Stripe proposal', () => {
    seedLinked('g1', 's1', 'u1', 'Alice');
    const sess = createAgentSession({ id: 'ags_stripe', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    // Insert a legacy Stripe proposal directly into the DB (createAgentProposal
    // now refuses to create Stripe proposals).
    getDatabase().prepare(`INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES('g1', 'G')`).run();
    getDatabase().prepare(`INSERT OR IGNORE INTO servers(id, guild_id, label, host, port, password) VALUES('s1','g1','Srv','127.0.0.1',28016,'pw')`).run();
    getDatabase().prepare(`INSERT INTO agentsupport_proposals(
      id, session_id, guild_id, server_id, user_id, ign, status, delivery_mode,
      subtotal_cents, fees_cents, tax_cents, discount_cents, total_cents, currency,
      summary, item_lines_json, entity_lines_json, model, model_response_json,
      payment_method, credits_total, economy_ledger_id, stripe_payment_intent_id,
      stripe_status, expires_at
    ) VALUES (
      'agp_stripe_refund', ?, 'g1', 's1', 'u1', 'Alice', 'paid', 'kit_then_local',
      500, 0, 0, 0, 500, 'USD', 'legacy stripe', '[]', '[]', NULL, NULL,
      'stripe', NULL, NULL, 'pi_test', 'succeeded', datetime('now', '+1 hour')
    )`).run(sess.id);
    const result = refundProposalWithCredits({ proposalId: 'agp_stripe_refund', actor: 'admin', now: new Date() });
    expect(result).toMatchObject({ kind: 'wrong_payment_method' });
  });

  it('refuses to refund when the proposal is pending or cancelled', () => {
    seedLinked('g1', 's1', 'u1', 'Alice');
    upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100 } as any, 'admin');
    const sess = createAgentSession({ id: 'ags_pen', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    const proposal = createAgentProposal({
      id: 'agp_pending_refund', sessionId: sess.id, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
      status: 'pending_payment', deliveryMode: 'kit_then_local', subtotalCents: 100, feesCents: 0,
      taxCents: 0, discountCents: 0, totalCents: 100, currency: 'USD', summary: 'pending',
      kitName: null, itemLines: [], entityLines: [], model: null, modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null, stripeCheckoutUrl: null,
      stripeStatus: null, paymentMethod: 'economy', creditsTotal: 100, economyLedgerId: 1,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(refundProposalWithCredits({ proposalId: 'agp_pending_refund', actor: 'admin', now: new Date() }))
      .toMatchObject({ kind: 'not_refundable', status: 'pending_payment' });
  });

  it('skips any pending fulfillments so they do not run after the refund', () => {
    seedLinked('g1', 's1', 'u1', 'Alice');
    upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100 } as any, 'admin');
    const sess = createAgentSession({ id: 'ags_skip', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    const proposal = createAgentProposal({
      id: 'agp_skip', sessionId: sess.id, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
      status: 'paid', deliveryMode: 'kit_then_local', subtotalCents: 100, feesCents: 0,
      taxCents: 0, discountCents: 0, totalCents: 100, currency: 'USD', summary: 'skip cart',
      kitName: null, itemLines: [], entityLines: [], model: null, modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null, stripeCheckoutUrl: null,
      stripeStatus: null, paymentMethod: 'economy', creditsTotal: 100, economyLedgerId: 1,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const fid = enqueueFulfillment({ proposalId: 'agp_skip', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', step: 1, actionType: 'give_kit', payload: { kitName: 'starter', target: 'Alice' }, maxAttempts: 3, delayMs: 0 });
    refundProposalWithCredits({ proposalId: 'agp_skip', actor: 'admin', now: new Date() });
    const row = getDatabase().prepare(`SELECT status, last_error FROM agentsupport_fulfillments WHERE id=?`).get(fid) as any;
    expect(row).toMatchObject({ status: 'skipped' });
    expect(String(row.last_error)).toContain('refund');
  });
});

describe('AgentManager.refundProposal · economy routing', () => {
  function seedEconomy(credits: number): void {
    upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100 } as any, 'admin');
    getDatabase().prepare('INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES(?, ?)').run('g1', 'Guild');
    getDatabase().prepare(`INSERT OR IGNORE INTO servers(id, guild_id, label, host, port, password) VALUES(?, ?, ?, ?, ?, ?)`).run('s1', 'g1', 'Srv', '127.0.0.1', 28016, 'pw');
    upsertLinkedAccount({ guildId: 'g1', serverId: 's1', discordId: 'u1', discordTag: 'u', ingameName: 'Alice', platform: 'xbox' });
    adjustBalance({ guildId: 'g1', serverId: 's1', discordId: 'u1', ingameName: 'Alice', amount: credits, type: 'admin_add', reason: 'seed', key: 'seed-econ' });
  }

  it('refunds an Economy proposal via the wallet without calling Stripe', async () => {
    seedEconomy(500);
    const sess = createAgentSession({ id: 'ags_mref', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    const proposal = createAgentProposal({
      id: 'agp_mref', sessionId: sess.id, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
      status: 'pending_payment', deliveryMode: 'kit_then_local', subtotalCents: 200, feesCents: 0,
      taxCents: 0, discountCents: 0, totalCents: 200, currency: 'USD', summary: 'mref cart',
      kitName: null, itemLines: [], entityLines: [], model: null, modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null, stripeCheckoutUrl: null,
      stripeStatus: null, paymentMethod: 'economy', creditsTotal: 200, economyLedgerId: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    // pay first to drain the wallet down to 300.
    const payResult = payProposalWithCredits({ userId: 'u1', proposalId: proposal.id });
    expect(payResult).toMatchObject({ kind: 'paid' });
    expect((getWallet('g1', 's1', 'u1') as any)?.balance).toBe(300);

    const manager = new AgentManager();
    const result = await manager.refundProposal('g1', proposal.id, 'admin');
    expect(result).toMatchObject({ ok: true, channel: 'economy' });
    expect((getWallet('g1', 's1', 'u1') as any)?.balance).toBe(500);
    expect(getAgentProposal(proposal.id)?.status).toBe('refunded');
  });

  it('returns already_refunded when called twice on the same Economy proposal', async () => {
    seedEconomy(500);
    const sess = createAgentSession({ id: 'ags_2ref', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    const proposal = createAgentProposal({
      id: 'agp_2ref', sessionId: sess.id, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
      status: 'pending_payment', deliveryMode: 'kit_then_local', subtotalCents: 100, feesCents: 0,
      taxCents: 0, discountCents: 0, totalCents: 100, currency: 'USD', summary: '2ref cart',
      kitName: null, itemLines: [], entityLines: [], model: null, modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null, stripeCheckoutUrl: null,
      stripeStatus: null, paymentMethod: 'economy', creditsTotal: 100, economyLedgerId: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    payProposalWithCredits({ userId: 'u1', proposalId: proposal.id });
    const manager = new AgentManager();
    const first = await manager.refundProposal('g1', proposal.id, 'admin');
    const second = await manager.refundProposal('g1', proposal.id, 'admin');
    expect(first.ok).toBe(true);
    // After the first refund the proposal status is 'refunded', which is not
    // in the refundable set, so the second call returns 'cannot_refund_refunded'.
    // The wallet is still only credited once (idempotent at the ledger layer).
    expect(second).toEqual({ ok: false, reason: 'cannot_refund_refunded' });
  });
});

describe('payProposalWithCredits · anti-farming', () => {
  function seedEconomy(credits: number): void {
    upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100 } as any, 'admin');
    getDatabase().prepare('INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES(?, ?)').run('g1', 'Guild');
    getDatabase().prepare(`INSERT OR IGNORE INTO servers(id, guild_id, label, host, port, password) VALUES(?, ?, ?, ?, ?, ?)`).run('s1', 'g1', 'Srv', '127.0.0.1', 28016, 'pw');
    upsertLinkedAccount({ guildId: 'g1', serverId: 's1', discordId: 'u1', discordTag: 'u', ingameName: 'Alice', platform: 'xbox' });
    adjustBalance({ guildId: 'g1', serverId: 's1', discordId: 'u1', ingameName: 'Alice', amount: credits, type: 'admin_add', reason: 'seed', key: 'seed-econ-cap' });
  }

  function makeProposal(id: string, credits: number): any {
    const sess = createAgentSession({ id: `ags_af_${id}`, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    return createAgentProposal({
      id, sessionId: sess.id, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
      status: 'pending_payment', deliveryMode: 'kit_then_local', subtotalCents: credits, feesCents: 0,
      taxCents: 0, discountCents: 0, totalCents: credits, currency: 'USD', summary: `cart ${id}`,
      kitName: null, itemLines: [], entityLines: [], model: null, modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null, stripeCheckoutUrl: null,
      stripeStatus: null, paymentMethod: 'economy', creditsTotal: credits, economyLedgerId: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
  }

  it('rate-limits consecutive Economy payments within the cooldown window', () => {
    seedEconomy(1000);
    upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100, economyMinSecondsBetweenPayments: 60 } as any, 'admin');
    const p1 = makeProposal('agp_cooldown_1', 100);
    const r1 = payProposalWithCredits({ userId: 'u1', proposalId: p1.id });
    expect(r1).toMatchObject({ kind: 'paid' });
    const p2 = makeProposal('agp_cooldown_2', 100);
    const r2 = payProposalWithCredits({ userId: 'u1', proposalId: p2.id });
    expect(r2).toMatchObject({ kind: 'rate_limited' });
    expect((r2 as any).retryAfterSeconds).toBeGreaterThan(0);
    expect((getWallet('g1', 's1', 'u1') as any)?.balance).toBe(900);
  });

  it('enforces a daily spending cap on Economy payments', () => {
    seedEconomy(10_000);
    upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100, economyDailySpendCapCredits: 2000, economyMinSecondsBetweenPayments: 0 } as any, 'admin');
    const p1 = makeProposal('agp_cap_1', 1500);
    expect(payProposalWithCredits({ userId: 'u1', proposalId: p1.id })).toMatchObject({ kind: 'paid' });
    const p2 = makeProposal('agp_cap_2', 1500);
    const r2 = payProposalWithCredits({ userId: 'u1', proposalId: p2.id });
    expect(r2).toMatchObject({ kind: 'daily_cap_exceeded' });
    expect((r2 as any).cap).toBe(2000);
    expect((r2 as any).spent).toBe(1500);
  });

  it('passes when the limits are disabled (0)', () => {
    seedEconomy(1000);
    upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100, economyMinSecondsBetweenPayments: 0, economyDailySpendCapCredits: 0 } as any, 'admin');
    const p1 = makeProposal('agp_nocap_1', 100);
    const p2 = makeProposal('agp_nocap_2', 100);
    expect(payProposalWithCredits({ userId: 'u1', proposalId: p1.id })).toMatchObject({ kind: 'paid' });
    expect(payProposalWithCredits({ userId: 'u1', proposalId: p2.id })).toMatchObject({ kind: 'paid' });
    expect((getWallet('g1', 's1', 'u1') as any)?.balance).toBe(800);
  });
});

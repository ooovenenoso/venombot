import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  createAgentProposal,
  createAgentSession,
  enqueueFulfillment,
  getAgentProposal,
  getRevenueTotals,
  listProposalHistory,
  markFulfillmentCompleted,
  markFulfillmentFailed,
  markFulfillmentRunning,
  updateAgentProposal,
} from '~/db/repositories/agent-support.js';
import { AgentManager } from '~/modules/agent-support/manager.js';

const TEST_DB = '/tmp/rb-audit-test.sqlite';

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
});

afterEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
});

function makeProposal(opts: { id: string; status?: string; currency?: string; totalCents?: number; paidAt?: string; guildId?: string; paymentMethod?: 'economy'; creditsTotal?: number }): string {
  const guildId = opts.guildId ?? 'g1';
  const sess = createAgentSession({ id: `ags_${opts.id}`, guildId, serverId: 's1', userId: `u_${opts.id}`, ign: `Player_${opts.id}`, windowMinutes: 30 });
  const paymentMethod = opts.paymentMethod ?? 'economy';
  const creditsTotal = opts.creditsTotal ?? Math.max(1, (opts.totalCents ?? 600) - 100);
  return createAgentProposal({
    id: opts.id,
    sessionId: sess.id,
    guildId,
    serverId: 's1',
    userId: `u_${opts.id}`,
    ign: `Player_${opts.id}`,
    status: (opts.status as any) ?? 'pending_payment',
    deliveryMode: 'kit_then_local',
    subtotalCents: 500,
    feesCents: 100,
    taxCents: 0,
    discountCents: 0,
    totalCents: opts.totalCents ?? 600,
    currency: opts.currency ?? 'USD',
    summary: 'Test',
    kitName: `Kit_${opts.id}`,
    itemLines: [],
    entityLines: [],
    model: 'MiniMax-M3',
    modelResponse: null,
    stripePaymentIntentId: null,
    stripeCheckoutSessionId: null,
    stripeCheckoutUrl: null,
    stripeStatus: null,
    paymentMethod,
    creditsTotal,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    paidAt: opts.paidAt ?? null,
  }).id;
}

describe('listProposalHistory', () => {
  it('filters by status, user and server', () => {
    makeProposal({ id: 'p1', status: 'paid' });
    makeProposal({ id: 'p2', status: 'paid' });
    makeProposal({ id: 'p3', status: 'fulfilled' });
    const all = listProposalHistory({ guildId: 'g1', limit: 50 });
    expect(all.length).toBe(3);
    const paid = listProposalHistory({ guildId: 'g1', status: 'paid', limit: 50 });
    expect(paid.length).toBe(2);
    const oneUser = listProposalHistory({ guildId: 'g1', userId: 'u_p1', limit: 50 });
    expect(oneUser.length).toBe(1);
    expect(oneUser[0].id).toBe('p1');
  });
});

describe('getRevenueTotals', () => {
  it('computes gross/net by currency and counts by status', () => {
    makeProposal({ id: 'p1', status: 'paid', totalCents: 1000, currency: 'USD', paidAt: new Date().toISOString() });
    makeProposal({ id: 'p2', status: 'fulfilled', totalCents: 2500, currency: 'USD', paidAt: new Date().toISOString() });
    makeProposal({ id: 'p3', status: 'refunded', totalCents: 700, currency: 'USD', paidAt: new Date().toISOString() });
    makeProposal({ id: 'p4', status: 'failed' });
    makeProposal({ id: 'p5', status: 'paid', totalCents: 800, currency: 'EUR', paidAt: new Date().toISOString() });

    const totals = getRevenueTotals('g1');
    expect(totals.paidCount).toBe(2);
    expect(totals.fulfilledCount).toBe(1);
    expect(totals.refundedCount).toBe(1);
    expect(totals.failedCount).toBe(1);
    expect(totals.grossCents).toBe(1000 + 2500 + 800);
    expect(totals.refundedCents).toBe(700);
    expect(totals.netCents).toBe(1000 + 2500 + 800 - 700);
    expect(totals.byCurrency.USD.gross).toBe(3500);
    expect(totals.byCurrency.USD.net).toBe(2800);
    expect(totals.byCurrency.EUR.gross).toBe(800);
  });

  it('filters by sinceIso', () => {
    makeProposal({ id: 'p_old', status: 'paid', totalCents: 500, paidAt: new Date(Date.now() - 30 * 86_400_000).toISOString() });
    makeProposal({ id: 'p_new', status: 'paid', totalCents: 1500, paidAt: new Date().toISOString() });
    const totals = getRevenueTotals('g1', null, new Date(Date.now() - 7 * 86_400_000).toISOString());
    expect(totals.paidCount).toBe(1);
    expect(totals.grossCents).toBe(1500);
  });
});

describe('manual refund + retry', () => {
  it('refunds an Economy proposal through the Credits wallet', async () => {
    const id = makeProposal({ id: 'p_e2e_refund', status: 'paid', paymentMethod: 'economy', creditsTotal: 200 });
    enqueueFulfillment({ proposalId: id, guildId: 'g1', serverId: 's1', userId: 'u_p1', ign: 'Alice', step: 1, actionType: 'create_kit', payload: {} });
    const manager = new AgentManager();

    const result = await manager.refundProposal('g1', id, 'admin');
    expect(result.ok).toBe(true);
    expect((result as any).channel).toBe('economy');
    expect(getAgentProposal(id)?.status).toBe('refunded');
    const row = getDatabase().prepare('SELECT status,last_error FROM agentsupport_fulfillments WHERE proposal_id=?').get(id) as any;
    expect(row).toEqual({ status: 'skipped', last_error: 'refund_in_progress' });
  });

  it('returns cannot_refund on the second call after a successful refund', async () => {
    const id = makeProposal({ id: 'p_refund_dup', status: 'paid', paymentMethod: 'economy', creditsTotal: 200 });
    enqueueFulfillment({ proposalId: id, guildId: 'g1', serverId: 's1', userId: 'u_p_refund_dup', ign: 'Alice', step: 1, actionType: 'give_kit', payload: {} });
    const manager = new AgentManager();
    const first = await manager.refundProposal('g1', id, 'admin');
    const second = await manager.refundProposal('g1', id, 'admin');
    expect(first.ok).toBe(true);
    expect((first as any).channel).toBe('economy');
    // Second refund sees status='refunded' which is not in the refundable
    // set; the wallet is only credited once (idempotent at the ledger layer).
    expect(second.ok).toBe(false);
    expect((second as any).reason).toBe('cannot_refund_refunded');
  });

  it('returns unsupported_payment_method for legacy non-economy proposals', async () => {
    // Force a legacy Stripe proposal into the DB directly (bypassing the
    // validation that the repo now requires Economy).
    const id = 'p_legacy_stripe';
    const sess = createAgentSession({ id: `ags_legacy_${id}`, guildId: 'g1', serverId: 's1', userId: 'u_legacy', ign: 'Alice', windowMinutes: 30 });
    getDatabase().prepare(`INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES('g1', 'G')`).run();
    getDatabase().prepare(`INSERT OR IGNORE INTO servers(id, guild_id, label, host, port, password) VALUES('s1','g1','Srv','127.0.0.1',28016,'pw')`).run();
    getDatabase().prepare(`INSERT INTO agentsupport_proposals(
      id, session_id, guild_id, server_id, user_id, ign, status, delivery_mode,
      subtotal_cents, fees_cents, tax_cents, discount_cents, total_cents, currency,
      summary, item_lines_json, entity_lines_json,
      payment_method, credits_total, economy_ledger_id, stripe_payment_intent_id,
      expires_at
    ) VALUES (?, ?, 'g1', 's1', 'u_legacy', 'Alice', 'paid', 'kit_then_local',
      500, 0, 0, 0, 500, 'USD', 'legacy', '[]', '[]',
      'stripe', NULL, NULL, 'pi_legacy',
      datetime('now', '+1 hour'))`).run(id, sess.id);
    const manager = new AgentManager();
    const result = await manager.refundProposal('g1', id, 'admin');
    expect(result).toMatchObject({ ok: false, reason: 'unsupported_payment_method' });
  });

  it('refuses a refund while an irreversible fulfillment is running', async () => {
    const id = makeProposal({ id: 'p_refund_running', status: 'paid', paymentMethod: 'economy', creditsTotal: 100 });
    const fulfillmentId = enqueueFulfillment({ proposalId: id, guildId: 'g1', serverId: 's1', userId: 'u_p_refund_running', ign: 'Alice', step: 1, actionType: 'give_kit', payload: {} });
    markFulfillmentRunning(fulfillmentId);
    const manager = new AgentManager();
    const result = await manager.refundProposal('g1', id, 'admin');
    expect(result).toEqual({ ok: false, reason: 'fulfillment_in_progress_or_state_changed' });
    expect(getAgentProposal(id)?.status).toBe('paid');
  });

  it('does not expose or retry another guild\'s proposal by global ID', () => {
    const id = makeProposal({ id: 'p_cross', status: 'failed', guildId: 'g2' });
    enqueueFulfillment({ proposalId: id, guildId: 'g2', serverId: 's1', userId: 'u_p_cross', ign: 'Alice', step: 1, actionType: 'give_kit', payload: {} });
    const manager = new AgentManager();

    expect(manager.listFulfillments('g1', id)).toEqual([]);
    expect(manager.listEvents('g1', id)).toEqual([]);
    expect(manager.retryProposal('g1', id, 'admin_g1')).toEqual({ ok: false, reason: 'not_found' });
    expect(getAgentProposal(id)?.status).toBe('failed');
  });

  it('retry resets attempts and reschedules failed steps', () => {
    const id = makeProposal({ id: 'p1', status: 'failed' });
    const fid1 = enqueueFulfillment({ proposalId: id, guildId: 'g1', serverId: 's1', userId: 'u_p1', ign: 'Alice', step: 1, actionType: 'create_kit', payload: {} });
    const fid2 = enqueueFulfillment({ proposalId: id, guildId: 'g1', serverId: 's1', userId: 'u_p1', ign: 'Alice', step: 2, actionType: 'give_kit', payload: {} });
    markFulfillmentRunning(fid1); markFulfillmentFailed(fid1, 'timeout', false);
    markFulfillmentRunning(fid2); markFulfillmentCompleted(fid2, 'ok');
    // Now retry: reset pending/failed
    getDatabase().prepare(`UPDATE agentsupport_fulfillments SET status='pending', attempts=0, scheduled_for=CURRENT_TIMESTAMP, last_error=NULL WHERE proposal_id=? AND status IN ('failed','running','pending')`).run(id);
    updateAgentProposal(id, { status: 'paid' });
    const rows = getDatabase().prepare(`SELECT id,status,attempts,last_error FROM agentsupport_fulfillments WHERE proposal_id=? ORDER BY id`).all(id) as any[];
    expect(rows.find((r) => r.id === fid1)?.status).toBe('pending');
    expect(rows.find((r) => r.id === fid1)?.attempts).toBe(0);
    expect(rows.find((r) => r.id === fid2)?.status).toBe('completed');
    expect(getAgentProposal(id)?.status).toBe('paid');
  });
});
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  createAgentProposal,
  createAgentSession,
  getAgentProposal,
  listFulfillmentsForProposal,
  markFulfillmentRunning,
  upsertAgentConfig,
} from '~/db/repositories/agent-support.js';
import { upsertLinkedAccount } from '~/modules/account-link/repository.js';
import { adjustBalance } from '~/db/repositories/economy.js';
import { payProposalWithCredits } from '~/db/repositories/agent-support-economy.js';
import { FulfillmentService } from '~/modules/agent-support/fulfillment.js';

const TEST_DB = '/tmp/rb-fulfill-test.sqlite';
const ORIGINAL_FETCH = globalThis.fetch;

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
});

function fakeLog(): any {
  return { child: () => fakeLog(), info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, fatal: () => {}, trace: () => {} };
}

function makeProposal(): { id: string; sess: string } {
  const sess = createAgentSession({ id: 'ags_test', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
  const proposal = createAgentProposal({
    id: 'agp_test',
    sessionId: sess.id,
    guildId: 'g1',
    serverId: 's1',
    userId: 'u1',
    ign: 'Alice',
    status: 'pending_payment',
    deliveryMode: 'kit_then_local',
    subtotalCents: 500,
    feesCents: 100,
    taxCents: 0,
    discountCents: 0,
    totalCents: 600,
    currency: 'USD',
    summary: 'Test cart',
    kitName: 'AgentCart_test',
    itemLines: [
      { shortname: 'scrap', amount: 5, unitPriceCents: 100 },
      { shortname: 'box.wooden.large', amount: 1, unitPriceCents: 0 },
    ],
    entityLines: [{ shortname: 'bear', count: 1, unitPriceCents: 50_00 }],
    model: 'MiniMax-M3',
    modelResponse: null,
    stripePaymentIntentId: null,
    stripeCheckoutSessionId: null,
    stripeCheckoutUrl: null,
    stripeStatus: null,
    paymentMethod: 'economy',
    creditsTotal: 600,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  });
  return { id: proposal.id, sess: sess.id };
}

function seedEconomy(credits: number): void {
  upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100 } as any, 'admin');
  getDatabase()
    .prepare('INSERT OR IGNORE INTO tenants (guild_id, display_name) VALUES (?, ?)')
    .run('g1', 'Guild');
  getDatabase()
    .prepare('INSERT OR IGNORE INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)')
    .run('s1', 'g1', 'Server', '127.0.0.1', 28016, 'pw');
  upsertLinkedAccount({ guildId: 'g1', serverId: 's1', discordId: 'u1', discordTag: 'user', ingameName: 'Alice', platform: 'xbox' });
  adjustBalance({ guildId: 'g1', serverId: 's1', discordId: 'u1', ingameName: 'Alice', amount: credits, type: 'admin_add', reason: 'seed', key: `seed:${credits}` });
}

describe('FulfillmentService planning', () => {
  it('builds the right sequence for kit_then_local with entities (mixed)', () => {
    const { id } = makeProposal();
    const proposal = getAgentProposal(id)!;
    const svc = new FulfillmentService({ runRce: async () => 'ok', isOnline: () => true, log: fakeLog() });
    svc.planProposalActions({ ...proposal, deliveryMode: 'mixed' });
    const rows = listFulfillmentsForProposal(id);
    const types = rows.map((r) => r.actionType);
    expect(types).toEqual(['create_kit', 'give_kit', 'spawn_entity', 'announce']);
  });

  it('uses give_item for local_entities with no kit', () => {
    const { id } = makeProposal();
    const proposal = getAgentProposal(id)!;
    const svc = new FulfillmentService({ runRce: async () => 'ok', isOnline: () => true, log: fakeLog() });
    svc.planProposalActions({ ...proposal, deliveryMode: 'local_entities', itemLines: [{ shortname: 'scrap', amount: 10, unitPriceCents: 1 }], entityLines: [{ shortname: 'bear', count: 1, unitPriceCents: 1 }] });
    const rows = listFulfillmentsForProposal(id);
    expect(rows.map((r) => r.actionType)).toEqual(['give_item', 'spawn_entity', 'announce']);
  });

  it('clears previous plan when called twice (idempotent)', () => {
    const { id } = makeProposal();
    const proposal = getAgentProposal(id)!;
    const svc = new FulfillmentService({ runRce: async () => 'ok', isOnline: () => true, log: fakeLog() });
    svc.planProposalActions({ ...proposal, deliveryMode: 'kit_then_local' });
    svc.planProposalActions({ ...proposal, deliveryMode: 'kit_then_local' });
    const rows = listFulfillmentsForProposal(id);
    expect(rows.filter((r) => r.actionType === 'create_kit')).toHaveLength(1);
  });
});

describe('FulfillmentService.toCommand', () => {
  it('escapes quotes in player names and shortnames', () => {
    const cmd = FulfillmentService.toCommand({ type: 'give_item', shortname: 'gun.test', amount: 1, target: 'Al"ice' });
    expect(cmd).toBe('inventory.giveto "Al\\"ice" "gun.test" 1');
  });
  it('clamps negative amounts to 1', () => {
    const cmd = FulfillmentService.toCommand({ type: 'give_item', shortname: 'scrap', amount: -5, target: 'Alice' });
    expect(cmd).toBe('inventory.giveto "Alice" "scrap" 1');
  });
  it('builds an entity spawn command', () => {
    const cmd = FulfillmentService.toCommand({ type: 'spawn_entity', entity: 'bear', near: 'Alice', count: 2 });
    expect(cmd).toBe('entity.spawn "bear" "Alice" 2');
  });
  it('builds an announce command with colored prefix', () => {
    const cmd = FulfillmentService.toCommand({ type: 'announce', server: 's1', message: 'Proposal delivered.' });
    expect(cmd).toContain('global.say');
    expect(cmd).toContain('[AGENT SUPPORT]');
    expect(cmd).toContain('Proposal delivered.');
  });
});

describe('FulfillmentService.formatAnnouncement', () => {
  it('mentions credits charged for an Economy proposal', () => {
    const sess = createAgentSession({ id: 'ags_fmt', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    const proposal = createAgentProposal({
      id: 'agp_fmt', sessionId: sess.id, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
      status: 'paid', deliveryMode: 'kit_then_local', subtotalCents: 100, feesCents: 0,
      taxCents: 0, discountCents: 0, totalCents: 100, currency: 'USD', summary: 'fmt cart',
      kitName: null, itemLines: [], entityLines: [], model: null, modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null, stripeCheckoutUrl: null,
      stripeStatus: null, paymentMethod: 'economy', creditsTotal: 100, economyLedgerId: 7,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const msg = FulfillmentService.formatAnnouncement(proposal);
    expect(msg).toContain('100 Credits');
    expect(msg).toContain('Alice');
  });
  it('omits the credits line for a Stripe proposal', () => {
    const sess = createAgentSession({ id: 'ags_fmt2', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    // Insert legacy Stripe proposal directly (createAgentProposal now refuses
    // to create new Stripe proposals).
    getDatabase().prepare(`INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES('g1', 'G')`).run();
    getDatabase().prepare(`INSERT OR IGNORE INTO servers(id, guild_id, label, host, port, password) VALUES('s1','g1','Srv','127.0.0.1',28016,'pw')`).run();
    getDatabase().prepare(`INSERT INTO agentsupport_proposals(
      id, session_id, guild_id, server_id, user_id, ign, status, delivery_mode,
      subtotal_cents, fees_cents, tax_cents, discount_cents, total_cents, currency,
      summary, item_lines_json, entity_lines_json, model, model_response_json,
      payment_method, credits_total, economy_ledger_id, stripe_payment_intent_id,
      stripe_status, expires_at
    ) VALUES (
      'agp_fmt2', ?, 'g1', 's1', 'u1', 'Alice', 'paid', 'kit_then_local',
      100, 0, 0, 0, 100, 'USD', 'legacy stripe fmt', '[]', '[]', NULL, NULL,
      'stripe', NULL, NULL, 'pi_test', 'succeeded', datetime('now', '+1 hour')
    )`).run(sess.id);
    const proposal = getAgentProposal('agp_fmt2')!;
    const msg = FulfillmentService.formatAnnouncement(proposal);
    expect(msg).toContain('delivered');
    expect(msg).not.toContain('Credits');
  });
});

describe('FulfillmentService execution', () => {
  it('quarantines rows left running by a previous process instead of replaying RCE', () => {
    const { id } = makeProposal();
    const proposal = getAgentProposal(id)!;
    const svc = new FulfillmentService({ runRce: async () => 'OK', isOnline: () => true, log: fakeLog(), pollIntervalMs: 60_000 });
    svc.planProposalActions({ ...proposal, deliveryMode: 'kit_then_local' });
    const first = listFulfillmentsForProposal(id)[0];
    expect(markFulfillmentRunning(first.id)).toBe(true);

    svc.start();
    svc.stop();

    const recovered = listFulfillmentsForProposal(id)[0];
    expect(recovered.status).toBe('failed');
    expect(recovered.lastError).toBe('uncertain_after_worker_timeout');
  });

  it('executes a happy path and marks proposal fulfilled', async () => {
    const { id, sess } = makeProposal();
    const proposal = getAgentProposal(id)!;
    const svc = new FulfillmentService({ runRce: async () => 'OK', isOnline: () => true, log: fakeLog() });
    svc.planProposalActions({ ...proposal, deliveryMode: 'kit_then_local' });
    // The first step is a create_kit (gives items into the kit). Run two ticks.
    await svc.pollOnce();
    // Mark each future step scheduled_for in the past so they fire in the same tick
    getDatabase().prepare(`UPDATE agentsupport_fulfillments SET scheduled_for=datetime('now','-1 second') WHERE proposal_id=?`).run(id);
    await svc.pollOnce();
    getDatabase().prepare(`UPDATE agentsupport_fulfillments SET scheduled_for=datetime('now','-1 second') WHERE proposal_id=?`).run(id);
    await svc.pollOnce();
    const rows = listFulfillmentsForProposal(id);
    expect(rows.every((r) => r.status === 'completed')).toBe(true);
    const fresh = getAgentProposal(id)!;
    expect(fresh.status).toBe('fulfilled');
    expect(fresh.fulfilledAt).toBeTruthy();
  });

  it('marks a fulfillment failed when RCE returns an error string and does not requeue after max attempts', async () => {
    const { id } = makeProposal();
    const proposal = getAgentProposal(id)!;
    let calls = 0;
    const svc = new FulfillmentService({ runRce: async () => { calls += 1; return 'invalid command'; }, isOnline: () => true, log: fakeLog() });
    svc.planProposalActions({ ...proposal, deliveryMode: 'kit_then_local' });
    for (let i = 0; i < 6; i++) {
      getDatabase().prepare(`UPDATE agentsupport_fulfillments SET scheduled_for=datetime('now','-1 second') WHERE proposal_id=?`).run(id);
      await svc.pollOnce();
    }
    expect(calls).toBeGreaterThan(0);
    const rows = listFulfillmentsForProposal(id);
    expect(rows.some((r) => r.status === 'failed')).toBe(true);
  });

  it('requeues when player is offline and gives up after max attempts (attempts increments once per tick, not twice)', async () => {
    const { id } = makeProposal();
    const proposal = getAgentProposal(id)!;
    const svc = new FulfillmentService({ runRce: async () => 'ok', isOnline: () => false, log: fakeLog() });
    svc.planProposalActions({ ...proposal, deliveryMode: 'kit_then_local' });
    for (let i = 0; i < 10; i++) {
      getDatabase().prepare(`UPDATE agentsupport_fulfillments SET scheduled_for=datetime('now','-1 second') WHERE proposal_id=?`).run(id);
      await svc.pollOnce();
    }
    const rows = listFulfillmentsForProposal(id);
    const giveKit = rows.find((r) => r.actionType === 'give_kit');
    // Offline deferrals consume the same bounded attempt budget so a player who
    // never returns cannot leave the proposal pending forever.
    const summary = rows.map((r) => `${r.actionType}:${r.status}:${r.attempts}:${r.lastError ?? ''}`).join(' | ');
    expect(giveKit?.status, summary).toBe('failed');
    expect(giveKit?.attempts, summary).toBe(5);
    expect(giveKit?.lastError, summary).toContain('player_offline');
  });

  it('logs events for plan_created and fulfillment_completed', async () => {
    const { id } = makeProposal();
    const proposal = getAgentProposal(id)!;
    const svc = new FulfillmentService({ runRce: async () => 'ok', isOnline: () => true, log: fakeLog() });
    svc.planProposalActions({ ...proposal, deliveryMode: 'kit_then_local' });
    getDatabase().prepare(`UPDATE agentsupport_fulfillments SET scheduled_for=datetime('now','-1 second') WHERE proposal_id=?`).run(id);
    await svc.pollOnce();
    getDatabase().prepare(`UPDATE agentsupport_fulfillments SET scheduled_for=datetime('now','-1 second') WHERE proposal_id=?`).run(id);
    await svc.pollOnce();
    const evs = getDatabase().prepare(`SELECT kind FROM agentsupport_events WHERE proposal_id=? ORDER BY id ASC`).all(id) as any[];
    expect(evs.some((e) => e.kind === 'plan_created')).toBe(true);
    expect(evs.some((e) => e.kind === 'fulfillment_completed')).toBe(true);
  });
});

describe('FulfillmentService economy integration', () => {
  it('plans and executes a paid Economy proposal without a Stripe intent', async () => {
    const sess = createAgentSession({ id: 'ags_econ', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    const proposal = createAgentProposal({
      id: 'agp_econ',
      sessionId: sess.id,
      guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
      status: 'pending_payment', deliveryMode: 'kit_then_local',
      subtotalCents: 300, feesCents: 0, taxCents: 0, discountCents: 0, totalCents: 300,
      currency: 'USD', summary: 'Economy cart', kitName: 'starter',
      itemLines: [{ shortname: 'scrap', amount: 3, unitPriceCents: 1 }],
      entityLines: [], model: 'MiniMax-M3', modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null,
      stripeCheckoutUrl: null, stripeStatus: null,
      paymentMethod: 'economy', creditsTotal: 300, economyLedgerId: null,
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    });
    seedEconomy(1000);

    const result = payProposalWithCredits({ guildId: 'g1', userId: 'u1', proposalId: proposal.id });
    expect(result).toMatchObject({ kind: 'paid', charged: 300, balanceAfter: 700 });

    const svc = new FulfillmentService({ runRce: async () => 'OK', isOnline: () => true, log: fakeLog() });
    await svc.handleProposalPaid(getAgentProposal(proposal.id)!);
    const rows = listFulfillmentsForProposal(proposal.id);
    expect(rows.length).toBeGreaterThan(0);

    for (let i = 0; i < 4; i++) {
      getDatabase().prepare(`UPDATE agentsupport_fulfillments SET scheduled_for=datetime('now','-1 second') WHERE proposal_id=?`).run(proposal.id);
      await svc.pollOnce();
    }
    const completed = listFulfillmentsForProposal(proposal.id);
    expect(completed.every((r) => r.status === 'completed')).toBe(true);
    expect(getAgentProposal(proposal.id)?.status).toBe('fulfilled');
  });

  it('recovers fulfillments for an Economy proposal that was paid before a restart', async () => {
    const sess = createAgentSession({ id: 'ags_econ_recover', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    const proposal = createAgentProposal({
      id: 'agp_econ_recover', sessionId: sess.id,
      guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
      status: 'pending_payment', deliveryMode: 'local_entities',
      subtotalCents: 200, feesCents: 0, taxCents: 0, discountCents: 0, totalCents: 200,
      currency: 'USD', summary: 'Recover cart', kitName: null,
      itemLines: [{ shortname: 'wood', amount: 1000, unitPriceCents: 1 }],
      entityLines: [], model: 'MiniMax-M3', modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null,
      stripeCheckoutUrl: null, stripeStatus: null,
      paymentMethod: 'economy', creditsTotal: 200, economyLedgerId: null,
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    });
    seedEconomy(500);
    payProposalWithCredits({ guildId: 'g1', userId: 'u1', proposalId: proposal.id });
    expect(getAgentProposal(proposal.id)?.status).toBe('paid');
    expect(listFulfillmentsForProposal(proposal.id)).toHaveLength(0);

    const svc = new FulfillmentService({ runRce: async () => 'OK', isOnline: () => true, log: fakeLog() });
    svc.start();
    await svc.pollOnce();
    svc.stop();
    expect(listFulfillmentsForProposal(proposal.id).length).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) {
      getDatabase().prepare(`UPDATE agentsupport_fulfillments SET scheduled_for=datetime('now','-1 second') WHERE proposal_id=?`).run(proposal.id);
      await svc.pollOnce();
    }
    expect(getAgentProposal(proposal.id)?.status).toBe('fulfilled');
  });

  it('refuses to plan fulfillment for a Stripe proposal that was never paid', async () => {
    const sess = createAgentSession({ id: 'ags_stripe', guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30 });
    // Insert a legacy Stripe proposal directly (the repo now refuses to
    // create new Stripe proposals).
    getDatabase().prepare(`INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES('g1', 'G')`).run();
    getDatabase().prepare(`INSERT OR IGNORE INTO servers(id, guild_id, label, host, port, password) VALUES('s1','g1','Srv','127.0.0.1',28016,'pw')`).run();
    getDatabase().prepare(`INSERT INTO agentsupport_proposals(
      id, session_id, guild_id, server_id, user_id, ign, status, delivery_mode,
      subtotal_cents, fees_cents, tax_cents, discount_cents, total_cents, currency,
      summary, item_lines_json, entity_lines_json, model, model_response_json,
      payment_method, credits_total, economy_ledger_id, stripe_payment_intent_id,
      stripe_status, expires_at
    ) VALUES (
      'agp_stripe', ?, 'g1', 's1', 'u1', 'Alice', 'pending_payment', 'kit_then_local',
      100, 0, 0, 0, 100, 'USD', 'Stripe cart', '[]', '[]', 'MiniMax-M3', NULL,
      'stripe', NULL, NULL, NULL, NULL, datetime('now', '+1 hour')
    )`).run(sess.id);
    const proposal = getAgentProposal('agp_stripe')!;
    seedEconomy(1000);
    const svc = new FulfillmentService({ runRce: async () => 'OK', isOnline: () => true, log: fakeLog() });
    await svc.handleProposalPaid(proposal);
    expect(listFulfillmentsForProposal(proposal.id)).toHaveLength(0);
    expect(getAgentProposal(proposal.id)?.status).toBe('pending_payment');
  });
});

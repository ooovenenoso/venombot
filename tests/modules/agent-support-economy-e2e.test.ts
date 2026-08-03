import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  createAgentProposal,
  createAgentSession,
  getAgentProposal,
  listFulfillmentsForProposal,
  upsertAgentConfig,
} from '~/db/repositories/agent-support.js';
import { adjustBalance, getWallet, listLedger } from '~/db/repositories/economy.js';
import { upsertLinkedAccount } from '~/modules/account-link/repository.js';
import { AgentManager } from '~/modules/agent-support/manager.js';
import { FulfillmentService, type RceCommandRunner, type OnlineProbe } from '~/modules/agent-support/fulfillment.js';

const TEST_DB = '/tmp/rb-agentsupport-economy-e2e-test.sqlite';

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  // Seed tenant + server + linked account + wallet for Alice.
  getDatabase()
    .prepare('INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES(?, ?)')
    .run('g1', 'Guild');
  getDatabase()
    .prepare(`INSERT OR IGNORE INTO servers(id, guild_id, label, host, port, password) VALUES(?, ?, ?, ?, ?, ?)`)
    .run('s1', 'g1', 'Srv', '127.0.0.1', 28016, 'pw');
});

afterEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
});

function silentLog() {
  // Minimal pino-shaped logger used by FulfillmentService.
  const noop = () => undefined;
  return {
    info: noop, warn: noop, error: noop, debug: noop, trace: noop, fatal: noop,
    child: () => silentLog(),
    level: 'info',
  } as any;
}

function makeProposal(id: string, credits: number) {
  const sess = createAgentSession({
    id: `ags_${id}`, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice', windowMinutes: 30,
  });
  return createAgentProposal({
    id, sessionId: sess.id, guildId: 'g1', serverId: 's1', userId: 'u1', ign: 'Alice',
    status: 'pending_payment',
    deliveryMode: 'kit_then_local',
    subtotalCents: credits, feesCents: 0, taxCents: 0, discountCents: 0, totalCents: credits,
    currency: 'USD', summary: `e2e cart ${id}`,
    kitName: null,
    itemLines: [{ shortname: 'scrap', amount: 1, unitPriceCents: credits }],
    entityLines: [],
    model: null, modelResponse: null,
    stripePaymentIntentId: null, stripeCheckoutSessionId: null, stripeCheckoutUrl: null,
    stripeStatus: null,
    paymentMethod: 'economy', creditsTotal: credits, economyLedgerId: null,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
}

describe('AgentSupport Economy end-to-end', () => {
  it('seeds an Economy proposal, pays it with Credits, runs RCE fulfillment, and audits the round-trip', async () => {
    // ── 1. Operator config ────────────────────────────────────────────────
    upsertAgentConfig('g1', 's1', {
      paymentMode: 'economy', creditsPerUsd: 100,
      economyMinSecondsBetweenPayments: 0,
      economyDailySpendCapCredits: 0,
    } as any, 'admin');

    // ── 2. Player identity + wallet ────────────────────────────────────────
    upsertLinkedAccount({ guildId: 'g1', serverId: 's1', discordId: 'u1', discordTag: 'u', ingameName: 'Alice', platform: 'xbox' });
    adjustBalance({ guildId: 'g1', serverId: 's1', discordId: 'u1', ingameName: 'Alice', amount: 500, type: 'admin_add', reason: 'e2e seed', key: 'e2e-seed' });
    expect((getWallet('g1', 's1', 'u1') as any)?.balance).toBe(500);

    // ── 3. Pending Economy proposal created by the parser/manager ────────
    const proposal = makeProposal('agp_e2e', 200);
    expect(getAgentProposal(proposal.id)?.status).toBe('pending_payment');

    // ── 4. RCE mock that records every command and returns OK ─────────────
    const rceCommands: Array<{ guild: string; server: string; cmd: string }> = [];
    const runRce: RceCommandRunner = async (g, s, cmd) => {
      rceCommands.push({ guild: g, server: s, cmd });
      return 'OK: command completed';
    };
    const isOnline: OnlineProbe = (_g, _s, ign) => ign.toLowerCase() === 'alice';

    // ── 5. Wire Manager ↔ Fulfillment ↔ RCE (mirrors src/modules/agent-support/index.ts) ──
    const fulfillment = new FulfillmentService({
      runRce,
      isOnline,
      log: silentLog(),
      pollIntervalMs: 5_000,
    });
    const manager = new AgentManager();
    manager.attachFulfillmentService(fulfillment);

    // ── 6. Player clicks "Pay with Credits" → manager.startEconomyCheckout ─
    const payResult = await manager.startEconomyCheckout('u1', proposal.id);
    expect(payResult).toMatchObject({ kind: 'paid', charged: 200 });
    expect((payResult as any).balanceAfter).toBe(300);

    // Wallet debited exactly once, ledger has the agentsupport_purchase entry.
    expect((getWallet('g1', 's1', 'u1') as any)?.balance).toBe(300);
    const ledgerEntries = listLedger('g1', 's1', 'u1', 10);
    expect(ledgerEntries).toHaveLength(2);
    expect(ledgerEntries[0]).toMatchObject({
      amount: -200,
      entry_type: 'agentsupport_purchase',
      reference_type: 'agentsupport_proposal',
      reference_id: proposal.id,
    });

    // Proposal snapshot:
    const paid = getAgentProposal(proposal.id);
    expect(paid?.status).toBe('paid');
    expect(paid?.economyLedgerId).toBe(Number(ledgerEntries[0].id));

    // Fulfillment rows were planned on payment.
    const steps = listFulfillmentsForProposal(proposal.id);
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((s) => ['pending', 'running'].includes(s.status))).toBe(true);

    // ── 7. Poll loop picks the rows and sends commands to RCE ─────────────
    // pollOnce() runs through due rows until the list is empty. We may need
    // to poll several times with small backoff in between because the rows are
    // scheduled with non-zero delayMs between them (give_kit waits for the kit
    // to be created first, etc.).
    let safety = 40;
    while (safety-- > 0) {
      const before = listFulfillmentsForProposal(proposal.id);
      if (before.every((s) => s.status === 'completed' || s.status === 'skipped' || s.status === 'failed')) break;
      const processed = await fulfillment.pollOnce();
      if (processed === 0) {
        // Wait for the next scheduled row to become due.
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    // Diagnostic dump on failure.
    if (rceCommands.length === 0) {
      const all = listFulfillmentsForProposal(proposal.id);
      console.error('no RCE commands. fulfillment rows:', JSON.stringify(all, null, 2));
    }
    expect(rceCommands.length).toBeGreaterThan(0);
    expect(rceCommands.every((c) => c.guild === 'g1' && c.server === 's1')).toBe(true);

    // ── 9. All steps completed → proposal marked fulfilled ────────────────
    const after = listFulfillmentsForProposal(proposal.id);
    expect(after.every((s) => s.status === 'completed' || s.status === 'skipped')).toBe(true);
    expect(getAgentProposal(proposal.id)?.status).toBe('fulfilled');
  });

  it('replay-safe: a second click returns already_paid without re-debiting or re-running RCE', async () => {
    upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100, economyMinSecondsBetweenPayments: 0, economyDailySpendCapCredits: 0 } as any, 'admin');
    upsertLinkedAccount({ guildId: 'g1', serverId: 's1', discordId: 'u1', discordTag: 'u', ingameName: 'Alice', platform: 'xbox' });
    adjustBalance({ guildId: 'g1', serverId: 's1', discordId: 'u1', ingameName: 'Alice', amount: 500, type: 'admin_add', reason: 'replay seed', key: 'e2e-replay' });
    const proposal = makeProposal('agp_e2e_replay', 150);
    const runRce: RceCommandRunner = async () => 'OK';
    const fulfillment = new FulfillmentService({ runRce, isOnline: () => true, log: silentLog() });
    const manager = new AgentManager();
    manager.attachFulfillmentService(fulfillment);

    const first = await manager.startEconomyCheckout('u1', proposal.id);
    const second = await manager.startEconomyCheckout('u1', proposal.id);
    expect(first).toMatchObject({ kind: 'paid' });
    expect(second).toMatchObject({ kind: 'already_paid' });
    // Wallet debited only once.
    expect((getWallet('g1', 's1', 'u1') as any)?.balance).toBe(350);
    // And the ledger has a single payment row.
    const payments = listLedger('g1', 's1', 'u1', 10).filter((e) => e.entry_type === 'agentsupport_purchase');
    expect(payments).toHaveLength(1);
  });

  it('refund Economy: refundProposal returns Credits and rolls the proposal back without re-running RCE', async () => {
    upsertAgentConfig('g1', 's1', { paymentMode: 'economy', creditsPerUsd: 100, economyMinSecondsBetweenPayments: 0, economyDailySpendCapCredits: 0 } as any, 'admin');
    upsertLinkedAccount({ guildId: 'g1', serverId: 's1', discordId: 'u1', discordTag: 'u', ingameName: 'Alice', platform: 'xbox' });
    adjustBalance({ guildId: 'g1', serverId: 's1', discordId: 'u1', ingameName: 'Alice', amount: 500, type: 'admin_add', reason: 'refund seed', key: 'e2e-refund' });
    const proposal = makeProposal('agp_e2e_refund', 250);
    const rceCommands: string[] = [];
    const runRce: RceCommandRunner = async (_g, _s, cmd) => {
      rceCommands.push(cmd);
      return 'OK';
    };
    const fulfillment = new FulfillmentService({ runRce, isOnline: () => true, log: silentLog() });
    const manager = new AgentManager();
    manager.attachFulfillmentService(fulfillment);

    // Pay → wallet 250, proposal paid.
    const paid = await manager.startEconomyCheckout('u1', proposal.id);
    expect(paid).toMatchObject({ kind: 'paid' });
    expect((getWallet('g1', 's1', 'u1') as any)?.balance).toBe(250);

    // Refund → wallet 500 again, proposal refunded, fulfillments skipped.
    const refunded = await manager.refundProposal('g1', proposal.id, 'admin');
    expect(refunded).toMatchObject({ ok: true, channel: 'economy' });
    expect((getWallet('g1', 's1', 'u1') as any)?.balance).toBe(500);
    expect(getAgentProposal(proposal.id)?.status).toBe('refunded');
    expect(listFulfillmentsForProposal(proposal.id).every((s) => s.status === 'skipped')).toBe(true);

    // Run the poll loop — RCE must NOT receive any new commands after the refund.
    const cmdsBefore = rceCommands.length;
    await fulfillment.pollOnce();
    expect(rceCommands.length).toBe(cmdsBefore);
  });
});

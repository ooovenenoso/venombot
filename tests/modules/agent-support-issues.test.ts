import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { upsertServer } from '~/db/repositories/servers.js';
import { handleAgentSupport, handleAgentSupportModal } from '~/modules/agent-support/command.js';
import { AgentManager } from '~/modules/agent-support/manager.js';

const TEST_DB = '/tmp/rb-agentsupport-issues-test.sqlite';

function seedTenant(guildId: string, displayName: string): void {
  const db = new Database(TEST_DB);
  db.prepare(`INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES(?, ?)`).run(guildId, displayName);
  db.close();
}

function seedServer(guildId: string, id: string, label: string): void {
  upsertServer(guildId, { id, label, host: '1.2.3.4', port: 29415, password: 'x' });
}

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
});

afterEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  vi.unstubAllGlobals();
});

function fakeCommandInteraction(opts: {
  guildId: string | null;
  subcommand: string;
  userId?: string;
  server?: string | null;
  proposalId?: string | null;
}) {
  const { guildId, subcommand, userId = 'u1', server = null, proposalId = null } = opts;
  const repliers: any = { reply: vi.fn().mockResolvedValue(undefined), editReply: vi.fn().mockResolvedValue(undefined), deferReply: vi.fn().mockResolvedValue(undefined), showModal: vi.fn().mockResolvedValue(undefined) };
  return {
    guildId,
    user: { id: userId, username: 'TestUser' },
    options: {
      getSubcommand: () => subcommand,
      getString: (name: string, _required?: boolean) => {
        if (name === 'server') return server;
        if (name === 'proposal_id') return proposalId;
        return null;
      },
      getInteger: () => null,
    },
    ...repliers,
  } as any;
}

function fakeModalInteraction(opts: { guildId: string | null; serverId: string; request: string; userId?: string }) {
  const { guildId, serverId, request, userId = 'u1' } = opts;
  const repliers: any = { reply: vi.fn().mockResolvedValue(undefined), editReply: vi.fn().mockResolvedValue(undefined), deferReply: vi.fn().mockResolvedValue(undefined) };
  return {
    guildId,
    user: { id: userId, username: 'TestUser' },
    customId: `agent_support:request:${serverId}`,
    fields: { getTextInputValue: () => request },
    ...repliers,
  } as any;
}

describe('AgentSupport · Issue 5 (DM / missing guildId)', () => {
  it('rejects /agentsupport status when invoked in a DM (no guildId)', async () => {
    seedTenant('g1', 'Test Guild');
    const manager = new AgentManager();
    const i = fakeCommandInteraction({ guildId: null, subcommand: 'status' });
    await handleAgentSupport(i, manager);
    expect(i.reply).toHaveBeenCalledTimes(1);
    const [payload] = (i.reply as any).mock.calls[0];
    expect(payload.content).toMatch(/inside a server/i);
  });

  it('rejects the modal submit when invoked in a DM', async () => {
    const manager = new AgentManager();
    const i = fakeModalInteraction({ guildId: null, serverId: 'main', request: 'give me 100 scrap' });
    await handleAgentSupportModal(i, manager);
    expect(i.reply).toHaveBeenCalledTimes(1);
    const [payload] = (i.reply as any).mock.calls[0];
    expect(payload.content).toMatch(/inside a server/i);
  });
});

describe('AgentSupport · Issue 1 (cancel/status with serverId="")', () => {
  it('resolves the right server from the user\'s active session when no server is provided', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'arena1', 'Arena 1v1');
    seedServer('g1', 'main', 'Main Server');
    const db = getDatabase();
    db.prepare(`INSERT INTO agentsupport_config(guild_id, server_id, enabled, model, currency) VALUES('g1','main', 1, 'MiniMax-M3', 'USD')`).run();
    // Create an active session on `main` for the user. expires_at is stored as ISO string so
    // it compares correctly against the `new Date().toISOString()` parameter used by
    // getActiveAgentSession.
    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    db.prepare(`INSERT INTO agentsupport_sessions(id, guild_id, server_id, user_id, ign, state, expires_at, message_count) VALUES('ags_x','g1','main','u1','Alice','collecting', ?, 0)`).run(futureIso);
    const manager = new AgentManager();
    const i = fakeCommandInteraction({ guildId: 'g1', subcommand: 'status' });
    await handleAgentSupport(i, manager);
    expect(i.reply).toHaveBeenCalledTimes(1);
    const [payload] = (i.reply as any).mock.calls[0];
    expect(payload.content).toContain('main');
    expect(payload.content).toContain('ags_x');
  });

  it('uses the explicitly-provided server for cancel/status', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'arena1', 'Arena 1v1');
    seedServer('g1', 'main', 'Main Server');
    const db = getDatabase();
    db.prepare(`INSERT INTO agentsupport_config(guild_id, server_id, enabled, model, currency) VALUES('g1','arena1', 1, 'MiniMax-M3', 'USD')`).run();
    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    db.prepare(`INSERT INTO agentsupport_sessions(id, guild_id, server_id, user_id, ign, state, expires_at, message_count) VALUES('ags_y','g1','arena1','u1','Alice','collecting', ?, 0)`).run(futureIso);
    const manager = new AgentManager();
    const i = fakeCommandInteraction({ guildId: 'g1', subcommand: 'status', server: 'arena1' });
    await handleAgentSupport(i, manager);
    const [payload] = (i.reply as any).mock.calls[0];
    expect(payload.content).toContain('arena1');
  });

  it('reports a clean "no active session" when there is no hint and the guild has multiple servers', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'arena1', 'Arena 1v1');
    seedServer('g1', 'main', 'Main Server');
    const manager = new AgentManager();
    const i = fakeCommandInteraction({ guildId: 'g1', subcommand: 'status' });
    await handleAgentSupport(i, manager);
    const [payload] = (i.reply as any).mock.calls[0];
    expect(payload.content).toMatch(/no active session/i);
  });
});

describe('AgentSupport · Issue 2 (checkout scope)', () => {
  it('scopes the "latest pending proposal" lookup to the resolved server', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    seedServer('g1', 'arena1', 'Arena 1v1');
    const db = getDatabase();
    db.prepare(`INSERT INTO agentsupport_config(guild_id, server_id, enabled, model, currency) VALUES('g1','main', 1, 'MiniMax-M3', 'USD')`).run();
    db.prepare(`INSERT INTO agentsupport_config(guild_id, server_id, enabled, model, currency) VALUES('g1','arena1', 1, 'MiniMax-M3', 'USD')`).run();
    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    db.prepare(`INSERT INTO agentsupport_sessions(id, guild_id, server_id, user_id, ign, state, expires_at, message_count) VALUES('ags_a','g1','arena1','u1','Alice','collecting', ?, 0)`).run(futureIso);
    db.prepare(`INSERT INTO agentsupport_sessions(id, guild_id, server_id, user_id, ign, state, expires_at, message_count) VALUES('ags_o','g1','main','u1','Alice','collecting', ?, 0)`).run(futureIso);
    // Two pending proposals for u1: one on main, one on arena1.
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO agentsupport_proposals(id, session_id, guild_id, server_id, user_id, ign, status, delivery_mode, subtotal_cents, fees_cents, tax_cents, discount_cents, total_cents, currency, model, expires_at, created_at, updated_at) VALUES('agp_arena','ags_a','g1','arena1','u1','Alice','pending_payment','mixed', 100, 0, 0, 0, 100, 'USD', 'MiniMax-M3', ?, ?, ?)`).run(futureIso, now, now);
    db.prepare(`INSERT INTO agentsupport_proposals(id, session_id, guild_id, server_id, user_id, ign, status, delivery_mode, subtotal_cents, fees_cents, tax_cents, discount_cents, total_cents, currency, model, expires_at, created_at, updated_at) VALUES('agp_main','ags_o','g1','main','u1','Alice','pending_payment','mixed', 200, 0, 0, 0, 200, 'USD', 'MiniMax-M3', ?, ?, ?)`).run(futureIso, now, now);
    const manager = new AgentManager();
    const i = fakeCommandInteraction({ guildId: 'g1', subcommand: 'checkout', server: 'main' });
    // Stub the Economy payment orchestrator to capture the proposalId that was actually passed.
    const startEconomy = vi.spyOn(manager, 'startEconomyCheckout').mockResolvedValue({ kind: 'not_found' } as any);
    await handleAgentSupport(i, manager);
    expect(startEconomy).toHaveBeenCalledTimes(1);
    const [userId, proposalId] = startEconomy.mock.calls[0];
    expect(userId).toBe('u1');
    expect(proposalId).toBe('agp_main');
  });
});

describe('AgentSupport · Issue 3 (sendUserTurn rotates chat when prior session is in terminal state)', () => {
  it('closes the old session and creates a fresh one when prior session is in `proposed` state', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const db = getDatabase();
    db.prepare(`INSERT INTO agentsupport_config(guild_id, server_id, enabled, model, currency) VALUES('g1','main', 1, 'MiniMax-M3', 'USD')`).run();
    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    db.prepare(`INSERT INTO agentsupport_sessions(id, guild_id, server_id, user_id, ign, state, expires_at, message_count) VALUES('ags_old','g1','main','u1','Alice','proposed', ?, 1)`).run(futureIso);
    const manager = new AgentManager();
    // Force the LLM call to fail so the test doesn't depend on the network; we only care about session rotation here.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in test')));
    await manager.sendUserTurn('g1', 'main', 'u1', 'Alice', 'now give me 50 wood');
    const sessions = db.prepare(`SELECT id, state FROM agentsupport_sessions WHERE user_id='u1' ORDER BY created_at ASC`).all() as any[];
    const oldSession = sessions.find((s) => s.id === 'ags_old');
    expect(oldSession?.state).toBe('closed');
    expect(sessions.length).toBeGreaterThanOrEqual(2);
  });
});

describe('AgentSupport · Issue 1 helper (resolveServerIdForUser)', () => {
  it('picks the server of the most recent proposal when there is no active session', () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    seedServer('g1', 'arena1', 'Arena 1v1');
    const db = getDatabase();
    const now = new Date().toISOString();
    const pastIso = new Date(Date.now() - 3600_000).toISOString();
    // Need a session first to satisfy the FK.
    db.prepare(`INSERT INTO agentsupport_sessions(id, guild_id, server_id, user_id, ign, state, expires_at, message_count) VALUES('sess_z','g1','arena1','u1','Alice','closed', ?, 0)`).run(pastIso);
    db.prepare(`INSERT INTO agentsupport_proposals(id, session_id, guild_id, server_id, user_id, ign, status, delivery_mode, subtotal_cents, fees_cents, tax_cents, discount_cents, total_cents, currency, model, expires_at, created_at, updated_at) VALUES('agp_z','sess_z','g1','arena1','u1','Alice','paid','mixed', 100, 0, 0, 0, 100, 'USD', 'MiniMax-M3', ?, ?, ?)`).run(pastIso, now, now);
    const manager = new AgentManager();
    expect(manager.resolveServerIdForUser('g1', 'u1', null)).toBe('arena1');
  });

  it('falls back to the only configured server when the user has no session and no proposal', () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'only', 'Only');
    const manager = new AgentManager();
    expect(manager.resolveServerIdForUser('g1', 'u1', null)).toBe('only');
  });

  it('returns "" when the guild has multiple servers and no hint exists', () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'a', 'A');
    seedServer('g1', 'b', 'B');
    const manager = new AgentManager();
    expect(manager.resolveServerIdForUser('g1', 'u1', null)).toBe('');
  });

  it('uses the preferred server when provided', () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'a', 'A');
    seedServer('g1', 'b', 'B');
    const manager = new AgentManager();
    expect(manager.resolveServerIdForUser('g1', 'u1', 'b')).toBe('b');
  });
});

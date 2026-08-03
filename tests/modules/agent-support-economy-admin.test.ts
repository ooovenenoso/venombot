import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { upsertServer } from '~/db/repositories/servers.js';
import { getAgentConfig, upsertAgentConfig } from '~/db/repositories/agent-support.js';
import { handleAgentSupportAdmin } from '~/modules/agent-support/admin-command.js';

const requireAuthzMock = vi.fn();
vi.mock('~/discord/authz.js', () => ({
  requireAuthz: (...args: unknown[]) => requireAuthzMock(...args),
}));

const TEST_DB = '/tmp/rb-agentsupport-economy-admin-test.sqlite';

function seedTenant(guildId: string, displayName: string): void {
  getDatabase()
    .prepare('INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES(?, ?)')
    .run(guildId, displayName);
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

function fakeInteraction(opts: {
  guildId: string;
  subcommand: string;
  userId?: string;
  server?: string;
  mode?: string | null;
  value?: number | null;
  settingValue?: string | null;
}) {
  const { guildId, subcommand, userId = 'u1', server = 'main', mode = null, value = null, settingValue = null } = opts;
  return {
    guildId,
    user: { id: userId },
    options: {
      getSubcommand: () => subcommand,
      getString: (n: string) => {
        if (n === 'server') return server;
        if (n === 'mode') return mode;
        if (n === 'setting') return settingValue;
        return null;
      },
      getInteger: (n: string) => {
        if (n === 'credits' || n === 'value') return value;
        return null;
      },
      getBoolean: () => null,
      getNumber: () => null,
      getUser: () => null,
    },
    reply: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
    deferReply: vi.fn().mockResolvedValue(undefined),
  } as any;
}

// The `setting:mode` tests below were removed because Stripe is no longer
// a configurable payment mode — AgentSupport is Economy-only since the
// removal. The credits-per-usd / cooldown / daily-cap subcommands below
// remain in effect.

describe('handleAgentSupportAdmin.payment-config (credits-per-usd)', () => {
  it('updates the conversion ratio', async () => {
    seedTenant('g1', 'Test');
    seedServer('g1', 'main', 'Main Server');
    requireAuthzMock.mockResolvedValue(true);
    const i = fakeInteraction({ guildId: 'g1', subcommand: 'payment-config', value: 250, settingValue: 'credits-per-usd' });
    await handleAgentSupportAdmin(i, {} as any);
    expect(getAgentConfig('g1', 'main').creditsPerUsd).toBe(250);
    expect(i.editReply).toHaveBeenCalledTimes(1);
  });

  it('reports the current ratio when only setting is provided', async () => {
    seedTenant('g1', 'Test');
    seedServer('g1', 'main', 'Main Server');
    upsertAgentConfig('g1', 'main', { creditsPerUsd: 75 } as any, 'admin');
    requireAuthzMock.mockResolvedValue(true);
    const i = fakeInteraction({ guildId: 'g1', subcommand: 'payment-config', settingValue: 'credits-per-usd' });
    await handleAgentSupportAdmin(i, {} as any);
    expect(String(i.editReply.mock.calls[0][0])).toContain('75');
  });
});

describe('handleAgentSupportAdmin.payment-config (economy-limits)', () => {
  it('shows both limits when called without args', async () => {
    seedTenant('g1', 'Test');
    seedServer('g1', 'main', 'Main Server');
    requireAuthzMock.mockResolvedValue(true);
    const i = fakeInteraction({ guildId: 'g1', subcommand: 'payment-config' });
    await handleAgentSupportAdmin(i, {} as any);
    const last = i.editReply.mock.calls[0][0] as string;
    expect(last).toContain('30s');
    expect(last).toContain('5000');
  });

  it('updates the cooldown', async () => {
    seedTenant('g1', 'Test');
    seedServer('g1', 'main', 'Main Server');
    requireAuthzMock.mockResolvedValue(true);
    const i = fakeInteraction({ guildId: 'g1', subcommand: 'payment-config', settingValue: 'economy-cooldown', value: 120 });
    await handleAgentSupportAdmin(i, {} as any);
    expect(getAgentConfig('g1', 'main').economyMinSecondsBetweenPayments).toBe(120);
  });

  it('updates the daily cap', async () => {
    seedTenant('g1', 'Test');
    seedServer('g1', 'main', 'Main Server');
    requireAuthzMock.mockResolvedValue(true);
    const i = fakeInteraction({ guildId: 'g1', subcommand: 'payment-config', settingValue: 'economy-daily-cap', value: 2500 });
    await handleAgentSupportAdmin(i, {} as any);
    expect(getAgentConfig('g1', 'main').economyDailySpendCapCredits).toBe(2500);
  });

  it('rejects an out-of-range cooldown', async () => {
    seedTenant('g1', 'Test');
    seedServer('g1', 'main', 'Main Server');
    requireAuthzMock.mockResolvedValue(true);
    const i = fakeInteraction({ guildId: 'g1', subcommand: 'payment-config', settingValue: 'economy-cooldown', value: 86_401 });
    await handleAgentSupportAdmin(i, {} as any);
    expect(String(i.editReply.mock.calls[0][0])).toContain('0 and 86400');
  });
});

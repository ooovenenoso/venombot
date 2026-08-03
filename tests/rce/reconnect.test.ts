import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';

import {
  initDatabase,
  closeDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { ensurePendingVenomSubscription } from '~/db/repositories/venom-saas.js';
import { __resetEnvForTests } from '~/env.js';
import { rce } from '~/rce/bridge.js';

const TEST_DB = '/tmp/rb-reconnect-test.sqlite';

describe('reconnect watcher', () => {
  beforeEach(() => {
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    closeDatabase();
    process.env.DISCORD_TOKEN = 'test-token';
    process.env.HOME_GUILD_ID = '123456789012345678';
    process.env.VENOM_INTERNAL_GUILD_IDS = '123456789012345678';
    process.env.VENOM_ENTITLEMENT_MODE = 'observe';
    __resetEnvForTests();
  });

  afterEach(() => {
    rce.destroy();
    closeDatabase();
    __resetEnvForTests();
  });

  it('exposes the expected public API', async () => {
    const mod = await import('~/rce/reconnect.js');
    expect(mod.watcher).toBeDefined();
    expect(typeof mod.watcher.start).toBe('function');
    expect(typeof mod.watcher.stop).toBe('function');
    expect(typeof mod.watcher.forgetServer).toBe('function');
    expect(typeof mod.reconnectAllServers).toBe('function');
  });

  it('sweep returns a report with the expected shape', async () => {
    const db = initDatabase(TEST_DB);
    runMigrations(db);

    const { reconnectAllServers } = await import('~/rce/reconnect.js');
    const report = await reconnectAllServers();
    expect(report).toMatchObject({
      total: 0,
      connected: 0,
      failed: expect.any(Array),
    });
    expect(report.failed).toEqual([]);
  });

  it('denies reconnect for a pending guild in enforce mode without attempting RCON', async () => {
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    db.prepare("INSERT INTO tenants(guild_id,display_name) VALUES('999999999999999999','Pending')").run();
    db.prepare("INSERT INTO servers(id,guild_id,label,host,port,password) VALUES('s1','999999999999999999','S1','127.0.0.1',28016,'secret')").run();
    ensurePendingVenomSubscription('999999999999999999');
    process.env.VENOM_ENTITLEMENT_MODE = 'enforce';
    __resetEnvForTests();

    const { reconnectAllServers } = await import('~/rce/reconnect.js');
    const report = await reconnectAllServers();
    expect(report).toMatchObject({ total: 1, connected: 0, failed: [] });
    expect(report.denied).toEqual([
      { id: 's1', guildId: '999999999999999999', reason: 'membership_pending' },
    ]);
  });

  it('forgetServer is a safe no-op for unknown servers', async () => {
    const { watcher } = await import('~/rce/reconnect.js');
    expect(() => watcher.forgetServer('g', 's')).not.toThrow();
    expect(() => watcher.forgetServer('', '')).not.toThrow();
  });
});

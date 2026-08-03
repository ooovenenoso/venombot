import { describe, it, beforeEach, expect } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  upsertServer,
  listServers,
  getServer,
  deleteServer,
} from '~/db/repositories/servers.js';

const TEST_DB = '/tmp/rb-servers-test.sqlite';
const GUILD = '123456789012345678';

describe('servers repo', () => {
  beforeEach(() => {
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    closeDatabase();
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'Test Guild');
  });

  it('upsertServer inserts and returns redacted snapshot', () => {
    const row = upsertServer(GUILD, { id: 'prod', label: 'Prod', host: '1.2.3.4', port: 28016, password: '***' });
    expect(row.id).toBe('prod');
    expect(row.password).toBe('redacted');
    expect(row).not.toHaveProperty('isDefault');
  });

  it('upsertServer is idempotent on (id, guild_id)', () => {
    upsertServer(GUILD, { id: 'prod', label: 'Prod', host: '1.2.3.4', port: 28016, password: 'old' });
    upsertServer(GUILD, { id: 'prod', label: 'Prod 2', host: '5.6.7.8', port: 28017, password: 'new' });
    const all = listServers(GUILD);
    expect(all).toHaveLength(1);
    expect(all[0].host).toBe('5.6.7.8');
  });

  it('deleteServer removes by (id, guild_id)', () => {
    upsertServer(GUILD, { id: 'prod', label: 'P', host: 'h', port: 1, password: 'p' });
    expect(deleteServer(GUILD, 'prod')).toBe(true);
    expect(getServer(GUILD, 'prod')).toBeNull();
  });

  it('isolates servers by guild', () => {
    const GUILD2 = '987654321098765432';
    getDatabase().prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD2, 'G2');
    upsertServer(GUILD, { id: 'a', label: 'A', host: 'h', port: 1, password: 'p' });
    upsertServer(GUILD2, { id: 'a', label: 'A', host: 'h', port: 1, password: 'p' });
    expect(listServers(GUILD)).toHaveLength(1);
    expect(listServers(GUILD2)).toHaveLength(1);
    // markers so the test runner keeps the variables referenced
    expect(typeof GUILD2).toBe('string');
  });
});
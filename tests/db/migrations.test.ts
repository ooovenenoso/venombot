import { describe, it, beforeEach, expect } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import { initDatabase, closeDatabase, getDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';

const TEST_DB = '/tmp/rb-migrations-test.sqlite';

describe('migrations', () => {
  beforeEach(() => {
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    closeDatabase();
  });

  it('creates core and VenomBot SaaS tables on a fresh DB', () => {
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as { name: string }[];
    const names = tables.map((t) => t.name);
    expect(names).toContain('tenants');
    expect(names).toContain('servers');
    expect(names).toContain('roles');
    expect(names).toContain('channels');
    expect(names).toContain('venom_subscriptions');
    expect(names).toContain('venom_server_slots');
    expect(names).toContain('venom_billing_events');
    expect(names).toContain('venom_connect_dashboard_capabilities');
  });

  it('is idempotent (running twice does not error)', () => {
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    expect(() => runMigrations(db)).not.toThrow();
  });

  it('removes the legacy cascading tenant FK without losing consumed nonces', () => {
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    db.exec(`
      DROP TABLE venom_connect_dashboard_capabilities;
      CREATE TABLE venom_connect_dashboard_capabilities (
        nonce TEXT PRIMARY KEY,
        guild_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        consumed_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY(guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
      );
      INSERT INTO tenants (guild_id, display_name) VALUES ('12345678901234567', 'Legacy tenant');
      INSERT INTO venom_connect_dashboard_capabilities (nonce, guild_id, expires_at)
        VALUES ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '12345678901234567', 4102444800);
    `);
    runMigrations(db);
    expect(db.prepare(`PRAGMA foreign_key_list(venom_connect_dashboard_capabilities)`).all()).toHaveLength(0);
    db.prepare(`DELETE FROM tenants WHERE guild_id = ?`).run('12345678901234567');
    expect(db.prepare(`SELECT COUNT(*) FROM venom_connect_dashboard_capabilities`).pluck().get()).toBe(1);
  });

  it('enables WAL and foreign keys', () => {
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    const journalMode = db.pragma('journal_mode', { simple: true });
    const fk = db.pragma('foreign_keys', { simple: true });
    expect(journalMode).toBe('wal');
    expect(fk).toBe(1);
    expect(getDatabase()).toBeDefined();
  });
});
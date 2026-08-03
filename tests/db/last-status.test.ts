/**
 * Tests for the last-known-state pin on the `servers` table.
 *
 * Covers:
 *   - migration adds last_status_json (TEXT) and last_status_at (INTEGER)
 *     columns idempotently
 *   - setServerLastStatus persists a snapshot and returns true
 *   - setServerLastStatus on an unknown (guildId, id) returns false
 *   - getServerLastStatus returns {at:null, info:null} for a never-reported server
 *   - getServerLastStatus returns the parsed JSON
 *   - getServerLastStatus survives corrupted JSON (returns at, info:null)
 *   - calling setServerLastStatus twice keeps the latest snapshot
 *   - upsertServer does NOT touch last_status_*
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  upsertServer,
  getServerLastStatus,
  setServerLastStatus,
  getServer,
} from '~/db/repositories/servers.js';

const DB_PATH = '/tmp/rustbridge-last-status-test.sqlite';

function freshDb(): void {
  if (existsSync(DB_PATH)) unlinkSync(DB_PATH);
  if (existsSync(DB_PATH + '-wal')) unlinkSync(DB_PATH + '-wal');
  if (existsSync(DB_PATH + '-shm')) unlinkSync(DB_PATH + '-shm');
}

describe('last_status columns', () => {
  beforeEach(() => {
    freshDb();
    process.env.DB_PATH = DB_PATH;
    initDatabase(DB_PATH);
    // Run migrations BEFORE inserting the tenant — the tenants table
    // itself is created by runMigrations.
    runMigrations(getDatabase());
    // Seed a tenant so the FK on servers(guild_id) is satisfied.
    getDatabase()
      .prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)')
      .run('g1', 'Test Guild');
  });

  afterEach(() => {
    closeDatabase();
    delete process.env.DB_PATH;
  });

  it('migration adds last_status_json (TEXT) and last_status_at (INTEGER) columns idempotently', () => {
    runMigrations(getDatabase());
    const cols = getDatabase()
      .prepare('PRAGMA table_info(servers)')
      .all() as Array<{ name: string; type: string }>;
    const lastJson = cols.find((c) => c.name === 'last_status_json');
    const lastAt = cols.find((c) => c.name === 'last_status_at');
    expect(lastJson?.type).toBe('TEXT');
    expect(lastAt?.type).toBe('INTEGER');

    // Re-running migrations should be a no-op (no "duplicate column" errors).
    expect(() => runMigrations(getDatabase())).not.toThrow();
  });

  it('setServerLastStatus persists a snapshot and returns true', () => {
    runMigrations(getDatabase());
    upsertServer('g1', {
      id: 'srv1',
      label: 'Srv',
      host: '1.2.3.4',
      port: 1234,
      password: 'redacted',
    });
    const at = Date.now();
    const ok = setServerLastStatus(
      'g1',
      'srv1',
      { Players: 24, MaxPlayers: 100, Map: 'Procedural', Framerate: 30 },
      at,
    );
    expect(ok).toBe(true);
    const got = getServerLastStatus('g1', 'srv1');
    expect(got.at).toBe(at);
    expect(got.info).toEqual({
      Players: 24,
      MaxPlayers: 100,
      Map: 'Procedural',
      Framerate: 30,
    });
  });

  it('setServerLastStatus returns false for unknown (guildId, id)', () => {
    runMigrations(getDatabase());
    const ok = setServerLastStatus('g1', 'nope', { Players: 0 }, Date.now());
    expect(ok).toBe(false);
  });

  it('getServerLastStatus returns {at:null, info:null} for a never-reported server', () => {
    runMigrations(getDatabase());
    upsertServer('g1', {
      id: 'srv1',
      label: 'Srv',
      host: '1.2.3.4',
      port: 1234,
      password: 'redacted',
    });
    const got = getServerLastStatus('g1', 'srv1');
    expect(got.at).toBeNull();
    expect(got.info).toBeNull();
  });

  it('calling setServerLastStatus twice keeps the latest snapshot', () => {
    runMigrations(getDatabase());
    upsertServer('g1', {
      id: 'srv1',
      label: 'Srv',
      host: '1.2.3.4',
      port: 1234,
      password: 'redacted',
    });
    const at1 = 1000;
    const at2 = 2000;
    setServerLastStatus('g1', 'srv1', { Players: 5 }, at1);
    setServerLastStatus('g1', 'srv1', { Players: 10 }, at2);
    const got = getServerLastStatus('g1', 'srv1');
    expect(got.at).toBe(at2);
    expect(got.info).toEqual({ Players: 10 });
  });

  it('upsertServer does NOT clear existing last_status_*', () => {
    runMigrations(getDatabase());
    upsertServer('g1', {
      id: 'srv1',
      label: 'Srv',
      host: '1.2.3.4',
      port: 1234,
      password: 'redacted',
    });
    const at = 5000;
    setServerLastStatus('g1', 'srv1', { Players: 42 }, at);
    // Re-upsert with a new label — should NOT touch last_status_*.
    upsertServer('g1', {
      id: 'srv1',
      label: 'NewLabel',
      host: '1.2.3.4',
      port: 1234,
      password: 'redacted',
    });
    const got = getServerLastStatus('g1', 'srv1');
    expect(got.at).toBe(at);
    expect(got.info).toEqual({ Players: 42 });
    // Confirm the label was updated though.
    expect(getServer('g1', 'srv1')?.label).toBe('NewLabel');
  });

  it('getServerLastStatus survives corrupted JSON (returns at, info:null)', () => {
    runMigrations(getDatabase());
    upsertServer('g1', {
      id: 'srv1',
      label: 'Srv',
      host: '1.2.3.4',
      port: 1234,
      password: 'redacted',
    });
    // Bypass the API and inject garbage directly.
    getDatabase()
      .prepare(
        'UPDATE servers SET last_status_json=?, last_status_at=? WHERE id=? AND guild_id=?',
      )
      .run('this is not JSON {', 9999, 'srv1', 'g1');
    const got = getServerLastStatus('g1', 'srv1');
    expect(got.at).toBe(9999);
    expect(got.info).toBeNull();
  });
});
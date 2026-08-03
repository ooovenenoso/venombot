/**
 * Tests for the mute / unmute column on the `servers` table.
 *
 * Covers:
 *   - schema migration adds `muted INTEGER NOT NULL DEFAULT 0` (idempotent)
 *   - isServerMuted returns false for new rows
 *   - setServerMuted flips the flag and returns the new state
 *   - setServerMuted returns null when the row doesn't exist
 *   - flipping muted=true twice is idempotent
 */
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
  isServerMuted,
  setServerMuted,
} from '~/db/repositories/servers.js';

const TEST_DB = '/tmp/rb-mute-test.sqlite';
const GUILD = '111122223333444455';

describe('servers.muted (schema + repo)', () => {
  beforeEach(() => {
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    closeDatabase();
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(
      GUILD,
      'Mute Test Guild',
    );
  });

  it('migration adds muted INTEGER NOT NULL DEFAULT 0', () => {
    const cols = getDatabase()
      .prepare('PRAGMA table_info(servers)')
      .all() as Array<{ name: string; notnull: number; dflt_value: string | null }>;
    const muted = cols.find((c) => c.name === 'muted');
    expect(muted).toBeTruthy();
    expect(muted!.notnull).toBe(1);
    expect(muted!.dflt_value).toBe('0');
  });

  it('migration is idempotent (running twice does not error)', () => {
    expect(() => runMigrations(getDatabase())).not.toThrow();
    expect(() => runMigrations(getDatabase())).not.toThrow();
  });

  it('a freshly inserted server is unmuted', () => {
    upsertServer(GUILD, {
      id: 'fresh',
      label: 'Fresh',
      host: '127.0.0.1',
      port: 28016,
      password: 'pw',
    });
    expect(isServerMuted(GUILD, 'fresh')).toBe(false);
  });

  it('setServerMuted(true) flips the flag and returns the new state', () => {
    upsertServer(GUILD, { id: 's1', label: 'S1', host: 'h', port: 1, password: 'p' });
    const newState = setServerMuted(GUILD, 's1', true);
    expect(newState).toBe(true);
    expect(isServerMuted(GUILD, 's1')).toBe(true);
  });

  it('setServerMuted(false) flips the flag back', () => {
    upsertServer(GUILD, { id: 's1', label: 'S1', host: 'h', port: 1, password: 'p' });
    setServerMuted(GUILD, 's1', true);
    const newState = setServerMuted(GUILD, 's1', false);
    expect(newState).toBe(false);
    expect(isServerMuted(GUILD, 's1')).toBe(false);
  });

  it('setServerMuted returns null for a non-existent server', () => {
    expect(setServerMuted(GUILD, 'does-not-exist', true)).toBeNull();
  });

  it('is idempotent — muting an already-muted server still returns true', () => {
    upsertServer(GUILD, { id: 's1', label: 'S1', host: 'h', port: 1, password: 'p' });
    setServerMuted(GUILD, 's1', true);
    const second = setServerMuted(GUILD, 's1', true);
    expect(second).toBe(true);
    expect(isServerMuted(GUILD, 's1')).toBe(true);
  });

  it('isolation: muting one server does not affect another', () => {
    upsertServer(GUILD, { id: 'a', label: 'A', host: 'h', port: 1, password: 'p' });
    upsertServer(GUILD, { id: 'b', label: 'B', host: 'h', port: 1, password: 'p' });
    setServerMuted(GUILD, 'a', true);
    expect(isServerMuted(GUILD, 'a')).toBe(true);
    expect(isServerMuted(GUILD, 'b')).toBe(false);
  });
});

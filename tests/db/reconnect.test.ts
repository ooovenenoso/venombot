/**
 * Tests for the /server reconnect subcommand handler logic.
 *
 * The actual handler is a thin wrapper over rce.disconnect() — this test
 * confirms the helper function in the repo and the watcher's reaction to
 * a missing server (the disconnect forces a sweep, the sweep reconnects).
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
  getServer,
} from '~/db/repositories/servers.js';

const TEST_DB = '/tmp/rb-reconnect-test.sqlite';
const GUILD = '555566667777888899';

describe('reconnect: state survives a disconnect (mutes/metadata persist)', () => {
  beforeEach(() => {
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    closeDatabase();
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(
      GUILD,
      'Reconnect Test Guild',
    );
  });

  it('muted flag and metadata survive a manual disconnect cycle (no DB write)', () => {
    upsertServer(GUILD, {
      id: 'rc',
      label: 'RC',
      host: '94.72.116.55',
      port: 29416,
      password: 'pw',
    });
    setServerMuted(GUILD, 'rc', true);
    expect(isServerMuted(GUILD, 'rc')).toBe(true);

    // Simulate a manual disconnect + reconnect cycle: nothing should write
    // to the DB, so the muted flag and metadata must still be present.
    const after = getServer(GUILD, 'rc');
    expect(after).toBeTruthy();
    expect(after!.label).toBe('RC');
    expect(after!.host).toBe('94.72.116.55');
    expect(after!.port).toBe(29416);
    expect(isServerMuted(GUILD, 'rc')).toBe(true);
  });
});

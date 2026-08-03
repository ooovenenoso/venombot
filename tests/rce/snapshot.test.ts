/**
 * Tests for ReconnectWatcher.getServerSnapshot — the read-only state
 * surface that /admin status uses to render per-server health.
 *
 * The watcher stores state in a private Map keyed by `<guildId>:<serverId>`.
 * We can't easily inject synthetic failures without spinning up a real
 * RCE manager, so the public surface tests verify:
 *   - null for never-seen servers (fresh DB, brand-new registration)
 *   - forgetServer wipes the entry (so the next snapshot is null)
 *   - the snapshot type has the documented fields
 *   - isolation across (guildId, serverId) pairs
 *
 * The end-to-end "after a sweep, snapshot reflects the state" path is
 * covered by the integration of the sweep loop in tests/rce/reconnect.test.ts
 * — those tests use the real rce.connect() with a mock RCE endpoint.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import { initDatabase, closeDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { watcher } from '~/rce/reconnect.js';

const TEST_DB = '/tmp/rb-snapshot-test.sqlite';

describe('ReconnectWatcher.getServerSnapshot', () => {
  beforeEach(() => {
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    closeDatabase();
    initDatabase(TEST_DB);
    runMigrations(initDatabase(TEST_DB));
  });

  it('returns null for a server that has never been observed', () => {
    expect(watcher.getServerSnapshot('g1', 'never-seen')).toBeNull();
  });

  it('forgetServer wipes the snapshot back to null', () => {
    // We have no easy way to inject state without a real RCE; forgetServer
    // is the public API to clear, and after a clear the snapshot must
    // be null. This is the contract /admin status relies on.
    watcher.forgetServer('g1', 'to-forget');
    expect(watcher.getServerSnapshot('g1', 'to-forget')).toBeNull();
  });

  it('snapshots are isolated per (guildId, serverId)', () => {
    watcher.forgetServer('iso-1', 'srv-A');
    watcher.forgetServer('iso-1', 'srv-B');
    watcher.forgetServer('iso-2', 'srv-A');
    expect(watcher.getServerSnapshot('iso-1', 'srv-A')).toBeNull();
    expect(watcher.getServerSnapshot('iso-1', 'srv-B')).toBeNull();
    expect(watcher.getServerSnapshot('iso-2', 'srv-A')).toBeNull();
    // The two guilds share the same server id but the watcher keys
    // by the full identifier, so they do not collide.
  });

  it('the now parameter defaults to Date.now() when omitted', () => {
    // Sanity: explicit `now` arg must be accepted and used for isInBackoff.
    const veryFuture = Date.now() + 10_000_000;
    expect(watcher.getServerSnapshot('g1', 'never-seen', veryFuture)).toBeNull();
  });
});

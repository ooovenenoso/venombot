/**
 * Tests for the broadcasts repository.
 *
 * Covers:
 *   - insertBroadcast / getBroadcastById roundtrip.
 *   - listBroadcasts(guildId) returns rows ordered and scoped.
 *   - getActiveBroadcasts() filters enabled=1.
 *   - patchBroadcast partial updates + returns updated row.
 *   - deleteBroadcast returns true only on actual delete.
 *   - markBroadcastSent sets last_sent_at and returns the new value.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  insertBroadcast,
  getBroadcastById,
  listBroadcasts,
  listBroadcastsByServer,
  getActiveBroadcasts,
  patchBroadcast,
  deleteBroadcast,
  markBroadcastSent,
} from '~/db/repositories/broadcasts.js';

const GUILD = '123456789012345678';
const TEST_DB = '/tmp/rb-broadcasts-test.sqlite';

function freshDb(): void {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  getDatabase()
    .prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)')
    .run(GUILD, 'G');
}

describe('broadcasts repository', () => {
  beforeEach(freshDb);

  it('insertBroadcast returns the rowid and getBroadcastById roundtrips it', () => {
    const id = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'hello',
      intervalMin: 5,
      createdBy: 'user1',
    });
    expect(id).toBeGreaterThan(0);
    const row = getBroadcastById(id);
    expect(row).toBeTruthy();
    expect(row?.id).toBe(id);
    expect(row?.guildId).toBe(GUILD);
    expect(row?.serverId).toBe('main');
    expect(row?.message).toBe('hello');
    expect(row?.intervalMin).toBe(5);
    expect(row?.enabled).toBe(true);
    expect(row?.createdBy).toBe('user1');
    expect(row?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(row?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(row?.lastSentAt).toBeNull();
  });

  it('getBroadcastById returns null for unknown ids', () => {
    expect(getBroadcastById(99999)).toBeNull();
  });

  it('CHECK constraint rejects interval_min <= 0', () => {
    expect(() =>
      insertBroadcast({
        guildId: GUILD,
        serverId: 'main',
        message: 'x',
        intervalMin: 0,
        createdBy: 'u',
      }),
    ).toThrow();
    expect(() =>
      insertBroadcast({
        guildId: GUILD,
        serverId: 'main',
        message: 'x',
        intervalMin: -1,
        createdBy: 'u',
      }),
    ).toThrow();
  });

  it('listBroadcasts scopes to the guild and orders by server_id', () => {
    insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'm1',
      intervalMin: 1,
      createdBy: 'u',
    });
    insertBroadcast({
      guildId: GUILD,
      serverId: 'wipe-island',
      message: 'm2',
      intervalMin: 2,
      createdBy: 'u',
    });
    // Other guild needs a tenants row to satisfy the FK on
    // broadcasts(guild_id) REFERENCES tenants(guild_id).
    getDatabase()
      .prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)')
      .run('other-guild', 'O');
    insertBroadcast({
      guildId: 'other-guild',
      serverId: 'main',
      message: 'm3',
      intervalMin: 3,
      createdBy: 'u',
    });
    const rows = listBroadcasts(GUILD);
    expect(rows).toHaveLength(2);
    expect(rows[0].serverId).toBe('main');
    expect(rows[1].serverId).toBe('wipe-island');
  });

  it('listBroadcastsByServer scopes to (guild, server)', () => {
    insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'm1',
      intervalMin: 1,
      createdBy: 'u',
    });
    insertBroadcast({
      guildId: GUILD,
      serverId: 'wipe-island',
      message: 'm2',
      intervalMin: 2,
      createdBy: 'u',
    });
    const rows = listBroadcastsByServer(GUILD, 'main');
    expect(rows).toHaveLength(1);
    expect(rows[0].serverId).toBe('main');
    expect(rows[0].message).toBe('m1');
  });

  it('getActiveBroadcasts returns only enabled=1 rows across all guilds', () => {
    const id1 = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'm1',
      intervalMin: 1,
      createdBy: 'u',
    });
    const id2 = insertBroadcast({
      guildId: GUILD,
      serverId: 'wipe-island',
      message: 'm2',
      intervalMin: 2,
      createdBy: 'u',
    });
    getDatabase()
      .prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)')
      .run('other-guild', 'O');
    insertBroadcast({
      guildId: 'other-guild',
      serverId: 'main',
      message: 'm3',
      intervalMin: 3,
      createdBy: 'u',
    });
    patchBroadcast(id2, { enabled: false });
    const active = getActiveBroadcasts();
    expect(active).toHaveLength(2);
    expect(active.some((r) => r.id === id1)).toBe(true);
    expect(active.some((r) => r.id === id2)).toBe(false);
  });

  it('patchBroadcast partial updates only the provided fields', () => {
    const id = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'orig',
      intervalMin: 5,
      createdBy: 'u',
    });
    const updated = patchBroadcast(id, { message: 'new' });
    expect(updated?.message).toBe('new');
    expect(updated?.intervalMin).toBe(5);
    expect(updated?.enabled).toBe(true);
  });

  it('patchBroadcast returns null for unknown ids', () => {
    expect(patchBroadcast(99999, { enabled: false })).toBeNull();
  });

  it('deleteBroadcast returns true and removes the row', () => {
    const id = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    expect(deleteBroadcast(id)).toBe(true);
    expect(getBroadcastById(id)).toBeNull();
  });

  it('deleteBroadcast returns false on a missing id', () => {
    expect(deleteBroadcast(99999)).toBe(false);
  });

  it('markBroadcastSent writes last_sent_at and returns the new ms epoch', () => {
    const id = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    const t0 = Date.now();
    const lastSentAt = markBroadcastSent(id);
    expect(lastSentAt).not.toBeNull();
    expect(lastSentAt!).toBeGreaterThanOrEqual(t0);
    const row = getBroadcastById(id);
    expect(row?.lastSentAt).toBe(lastSentAt);
  });

  it('markBroadcastSent returns null when the row is gone', () => {
    const id = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    deleteBroadcast(id);
    expect(markBroadcastSent(id)).toBeNull();
  });
});

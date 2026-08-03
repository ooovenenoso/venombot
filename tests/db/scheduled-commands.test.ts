/**
 * Tests for the scheduled_commands repository.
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
  insertScheduledCommand,
  getScheduledCommandById,
  listScheduledCommands,
  listScheduledCommandsByServer,
  getActiveScheduledCommands,
  patchScheduledCommand,
  deleteScheduledCommand,
  markScheduledCommandSent,
} from '~/db/repositories/scheduled-commands.js';

const GUILD = '123456789012345678';
const TEST_DB = '/tmp/rb-scheduled-cmd-test.sqlite';

function freshDb(): void {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  getDatabase()
    .prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)')
    .run(GUILD, 'G');
}

describe('scheduled_commands repository', () => {
  beforeEach(freshDb);

  it('insertScheduledCommand roundtrips through getScheduledCommandById', () => {
    const id = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'main',
      commandText: 'say <color=red>hi</color>',
      intervalMin: 3,
      createdBy: 'u',
    });
    expect(id).toBeGreaterThan(0);
    const row = getScheduledCommandById(id);
    expect(row).toBeTruthy();
    expect(row?.commandText).toBe('say <color=red>hi</color>');
    expect(row?.intervalMin).toBe(3);
    expect(row?.enabled).toBe(true);
    expect(row?.lastSentAt).toBeNull();
  });

  it('getScheduledCommandById returns null for unknown ids', () => {
    expect(getScheduledCommandById(99999)).toBeNull();
  });

  it('CHECK constraint rejects interval_min <= 0', () => {
    expect(() =>
      insertScheduledCommand({
        guildId: GUILD,
        serverId: 'main',
        commandText: 'say hi',
        intervalMin: 0,
        createdBy: 'u',
      }),
    ).toThrow();
  });

  it('listScheduledCommands scopes to the guild, ordered by server_id', () => {
    insertScheduledCommand({
      guildId: GUILD,
      serverId: 'a',
      commandText: 'say a',
      intervalMin: 1,
      createdBy: 'u',
    });
    insertScheduledCommand({
      guildId: GUILD,
      serverId: 'b',
      commandText: 'global.say b',
      intervalMin: 2,
      createdBy: 'u',
    });
    getDatabase()
      .prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)')
      .run('other-guild', 'O');
    insertScheduledCommand({
      guildId: 'other-guild',
      serverId: 'a',
      commandText: 'say c',
      intervalMin: 3,
      createdBy: 'u',
    });
    const rows = listScheduledCommands(GUILD);
    expect(rows).toHaveLength(2);
    expect(rows[0].serverId).toBe('a');
    expect(rows[1].serverId).toBe('b');
  });

  it('listScheduledCommandsByServer scopes to (guild, server)', () => {
    insertScheduledCommand({
      guildId: GUILD,
      serverId: 'a',
      commandText: 'say a',
      intervalMin: 1,
      createdBy: 'u',
    });
    insertScheduledCommand({
      guildId: GUILD,
      serverId: 'b',
      commandText: 'say b',
      intervalMin: 1,
      createdBy: 'u',
    });
    const rows = listScheduledCommandsByServer(GUILD, 'a');
    expect(rows).toHaveLength(1);
    expect(rows[0].serverId).toBe('a');
  });

  it('getActiveScheduledCommands returns enabled rows and skips disabled', () => {
    const id1 = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'a',
      commandText: 'say a',
      intervalMin: 1,
      createdBy: 'u',
    });
    const id2 = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'b',
      commandText: 'say b',
      intervalMin: 1,
      createdBy: 'u',
    });
    patchScheduledCommand(id2, { enabled: false });
    const active = getActiveScheduledCommands();
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe(id1);
  });

  it('patchScheduledCommand partial updates only the provided fields', () => {
    const id = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'a',
      commandText: 'orig',
      intervalMin: 5,
      createdBy: 'u',
    });
    const updated = patchScheduledCommand(id, { commandText: 'new' });
    expect(updated?.commandText).toBe('new');
    expect(updated?.intervalMin).toBe(5);
  });

  it('patchScheduledCommand returns null for unknown ids', () => {
    expect(patchScheduledCommand(99999, { enabled: false })).toBeNull();
  });

  it('deleteScheduledCommand returns true and removes the row', () => {
    const id = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'a',
      commandText: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    expect(deleteScheduledCommand(id)).toBe(true);
    expect(getScheduledCommandById(id)).toBeNull();
  });

  it('deleteScheduledCommand returns false on missing id', () => {
    expect(deleteScheduledCommand(99999)).toBe(false);
  });

  it('markScheduledCommandSent writes last_sent_at', () => {
    const id = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'a',
      commandText: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    const t0 = Date.now();
    const lastSentAt = markScheduledCommandSent(id);
    expect(lastSentAt).not.toBeNull();
    expect(lastSentAt!).toBeGreaterThanOrEqual(t0);
    expect(getScheduledCommandById(id)?.lastSentAt).toBe(lastSentAt);
  });

  it('markScheduledCommandSent returns null when the row is gone', () => {
    const id = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'a',
      commandText: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    deleteScheduledCommand(id);
    expect(markScheduledCommandSent(id)).toBeNull();
  });
});

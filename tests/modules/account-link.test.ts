import { describe, it, beforeEach, expect } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  upsertLinkedAccount,
  getLinkedAccount,
  unlinkByDiscord,
  listLinkedAccounts,
  listLinkedAccountsForUser,
  LinkedAccountExistsError,
} from '~/modules/account-link/repository.js';

const TEST_DB = '/tmp/rb-linked-test.sqlite';
const GUILD = '111111111111111111';
const SERVER_A = 'server-a';
const SERVER_B = 'server-b';

function seedServers(): void {
  const db = getDatabase();
  db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
  for (const id of [SERVER_A, SERVER_B]) {
    db.prepare(
      'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, GUILD, id, '127.0.0.1', 28000, 'pw');
  }
}

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  const db = initDatabase(TEST_DB);
  runMigrations(db);
  seedServers();
});

describe('linked_accounts repository', () => {
  it('inserts a new link', () => {
    const r = upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_A,
      discordId: 'd1',
      discordTag: 'alice#1',
      ingameName: 'Alice',
      platform: 'ps',
    });
    expect(r.ingameName).toBe('Alice');
    expect(r.platform).toBe('ps');
  });

  it('overwrites a link when same discord re-links on same server', () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_A,
      discordId: 'd1',
      discordTag: 'alice#1',
      ingameName: 'Alice',
      platform: 'ps',
    });
    const r = upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_A,
      discordId: 'd1',
      discordTag: 'alice#1',
      ingameName: 'AliceRenamed',
      platform: 'xbox',
    });
    expect(r.ingameName).toBe('AliceRenamed');
    expect(r.platform).toBe('xbox');
  });

  it('rejects when ingame_name is already linked to a different discord', () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_A,
      discordId: 'd1',
      discordTag: 'alice#1',
      ingameName: 'SameName',
      platform: 'ps',
    });
    expect(() =>
      upsertLinkedAccount({
        guildId: GUILD,
        serverId: SERVER_A,
        discordId: 'd2',
        discordTag: 'bob#2',
        ingameName: 'SameName',
        platform: 'xbox',
      }),
    ).toThrow(LinkedAccountExistsError);
  });

  it('allows same ign on different servers', () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_A,
      discordId: 'd1',
      discordTag: 'alice#1',
      ingameName: 'SameName',
      platform: 'ps',
    });
    expect(() =>
      upsertLinkedAccount({
        guildId: GUILD,
        serverId: SERVER_B,
        discordId: 'd2',
        discordTag: 'bob#2',
        ingameName: 'SameName',
        platform: 'xbox',
      }),
    ).not.toThrow();
  });

  it('getLinkedAccount returns undefined when missing', () => {
    expect(getLinkedAccount(GUILD, SERVER_A, 'missing')).toBeUndefined();
  });

  it('unlinkByDiscord returns true on success, false when no row', () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_A,
      discordId: 'd1',
      discordTag: 'alice#1',
      ingameName: 'Alice',
      platform: 'ps',
    });
    expect(unlinkByDiscord(GUILD, SERVER_A, 'd1')).toBe(true);
    expect(unlinkByDiscord(GUILD, SERVER_A, 'd1')).toBe(false);
  });

  it('listLinkedAccounts returns all on a server', () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_A,
      discordId: 'd1',
      discordTag: 'alice#1',
      ingameName: 'Alice',
      platform: 'ps',
    });
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_A,
      discordId: 'd2',
      discordTag: 'bob#2',
      ingameName: 'Bob',
      platform: 'xbox',
    });
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_B,
      discordId: 'd3',
      discordTag: 'carol#3',
      ingameName: 'Carol',
      platform: 'ps',
    });
    const list = listLinkedAccounts(GUILD, SERVER_A);
    expect(list).toHaveLength(2);
    expect(list.map((l) => l.ingameName).sort()).toEqual(['Alice', 'Bob']);
  });

  it('cascades delete when server is removed', () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_A,
      discordId: 'd1',
      discordTag: 'alice#1',
      ingameName: 'Alice',
      platform: 'ps',
    });
    getDatabase()
      .prepare('DELETE FROM servers WHERE guild_id=? AND id=?')
      .run(GUILD, SERVER_A);
    expect(listLinkedAccounts(GUILD, SERVER_A)).toHaveLength(0);
  });

  it('listLinkedAccountsForUser returns every server where that discord is linked', () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_A,
      discordId: 'd1',
      discordTag: 'alice#1',
      ingameName: 'Alice',
      platform: 'ps',
    });
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_B,
      discordId: 'd1',
      discordTag: 'alice#1',
      ingameName: 'AliceOnB',
      platform: 'xbox',
    });
    // other user on server A: should not show up
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER_A,
      discordId: 'd2',
      discordTag: 'bob#2',
      ingameName: 'Bob',
      platform: 'ps',
    });

    const list = listLinkedAccountsForUser(GUILD, 'd1');
    expect(list).toHaveLength(2);
    expect(list.map((l) => l.serverId).sort()).toEqual([SERVER_A, SERVER_B]);
  });

  it('listLinkedAccountsForUser returns empty array when user has no links', () => {
    expect(listLinkedAccountsForUser(GUILD, 'nobody')).toEqual([]);
  });
});

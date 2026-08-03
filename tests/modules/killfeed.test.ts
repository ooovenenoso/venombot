/**
 * Tests for the killfeed module: classifier, repository, and filter.
 */
import { describe, it, beforeEach, expect, vi } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { upsertLinkedAccount } from '~/modules/account-link/repository.js';
import {
  insertKill,
  getKillById,
  getRecent,
  getStats,
  getTop,
  getMatchup,
  getOptin,
  getEffectiveOptin,
  enableOptin,
  disableOptin,
  patchOptin,
  listOptins,
  type KillRow,
} from '~/modules/killfeed/repository.js';
import { shouldForward } from '~/modules/killfeed/filter.js';
import { resolveDiscord, classify, resolveParticipant } from '~/modules/killfeed/classifier.js';

const TEST_DB = '/tmp/rb-killfeed-test.sqlite';
const GUILD = '111111111111111111';
const SERVER = 'main';
const USER_ID = 'u-alice';
const USER_TAG = 'alice#1';

function seedServers(): void {
  const db = getDatabase();
  db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
  db.prepare(
    'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(SERVER, GUILD, 'Main Server Server', '127.0.0.1', 28000, 'pw');
}

function seedLink(): void {
  upsertLinkedAccount({
    guildId: GUILD,
    serverId: SERVER,
    discordId: USER_ID,
    discordTag: USER_TAG,
    ingameName: 'Alice',
    platform: 'ps',
  });
}

function makeKill(overrides: Partial<KillRow> = {}): KillRow {
  return {
    guildId: GUILD,
    serverId: SERVER,
    killedAt: 1700000000000 + (overrides.killedAt ? 0 : 0),
    victimIgn: 'Alice',
    victimType: 'Player',
    victimId: null,
    victimDiscordId: null,
    victimDiscordTag: null,
    killerIgn: 'Bob',
    killerType: 'Player',
    killerId: null,
    killerDiscordId: null,
    killerDiscordTag: null,
    ...overrides,
  };
}

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  seedServers();
  seedLink();
});

// ──────────── classifier ────────────

describe('killfeed classifier', () => {
  it('classifies a Player participant and resolves the discord link', async () => {
    const p = await resolveParticipant(GUILD, SERVER, {
      id: '123',
      name: 'Alice',
      type: 'Player' as any,
    });
    expect(p.ign).toBe('Alice');
    expect(p.type).toBe('Player');
    expect(p.entityId).toBeNull();
    expect(p.discordId).toBe(USER_ID);
    expect(p.discordTag).toBe(USER_TAG);
  });

  it('classifies a non-linked Player with null discord', async () => {
    const p = await resolveParticipant(GUILD, SERVER, {
      id: '321',
      name: 'Bob',
      type: 'Player' as any,
    });
    expect(p.discordId).toBeNull();
    expect(p.discordTag).toBeNull();
  });

  it('classifies a Natural kill (no entity id, no link)', async () => {
    const p = await resolveParticipant(GUILD, SERVER, {
      id: '0',
      name: 'thirst',
      type: 'Natural' as any,
    });
    expect(p.type).toBe('Natural');
    expect(p.entityId).toBeNull();
  });

  it('handles a missing participant gracefully', async () => {
    const p = await resolveParticipant(GUILD, SERVER, null);
    expect(p.ign).toBe('?');
    expect(p.type).toBe('Player');
  });

  it('resolveDiscord returns null when the ign is not linked', () => {
    expect(resolveDiscord(GUILD, SERVER, 'Bob')).toBeNull();
  });
});

// ──────────── filter ────────────

describe('killfeed filter', () => {
  const baseOptin = {
    guildId: GUILD,
    serverId: SERVER,
    enabled: true,
    pvp: true,
    pveNpc: false,
    pveEntity: false,
    pveNatural: false,
  };

  it('forwards Player-vs-Player only when pvp is on', () => {
    expect(shouldForward('Player', 'Player', baseOptin)).toBe(true);
    expect(shouldForward('Player', 'Player', { ...baseOptin, pvp: false })).toBe(false);
  });

  it('forwards Player-vs-Npc only when pve_npc is on', () => {
    expect(shouldForward('Player', 'Npc', { ...baseOptin, pveNpc: true })).toBe(true);
    expect(shouldForward('Player', 'Npc', baseOptin)).toBe(false);
  });

  it('forwards Player-vs-Entity only when pve_entity is on', () => {
    expect(shouldForward('Player', 'Entity', { ...baseOptin, pveEntity: true })).toBe(true);
    expect(shouldForward('Player', 'Entity', baseOptin)).toBe(false);
  });

  it('forwards Player-vs-Natural only when pve_natural is on', () => {
    expect(shouldForward('Player', 'Natural', { ...baseOptin, pveNatural: true })).toBe(true);
    expect(shouldForward('Player', 'Natural', baseOptin)).toBe(false);
  });

  it('skips non-player victims even if the flag matches', () => {
    expect(shouldForward('Npc', 'Player', { ...baseOptin, pvp: true })).toBe(false);
    expect(shouldForward('Entity', 'Player', { ...baseOptin, pvp: true })).toBe(false);
    expect(shouldForward('Natural', 'Player', { ...baseOptin, pvp: true })).toBe(false);
  });

  it('skips when optin is null or disabled', () => {
    expect(shouldForward('Player', 'Player', null)).toBe(false);
    expect(shouldForward('Player', 'Player', { ...baseOptin, enabled: false })).toBe(false);
  });
});

// ──────────── repository: insert / recent / getById ────────────

describe('killfeed repository: insert + get', () => {
  it('inserts a row and reads it back by id', () => {
    const id = (
      getDatabase()
        .prepare('SELECT last_insert_rowid() AS id') as any
    );
    insertKill(makeKill());
    const last = (getDatabase().prepare('SELECT last_insert_rowid() AS id').get() as { id: number }).id;
    const e = getKillById(last);
    expect(e?.victimIgn).toBe('Alice');
    expect(e?.killerIgn).toBe('Bob');
  });

  it('returns most recent kills in descending time order', () => {
    insertKill(makeKill({ killedAt: 1000, victimIgn: 'A', killerIgn: 'X' }));
    insertKill(makeKill({ killedAt: 2000, victimIgn: 'B', killerIgn: 'Y' }));
    insertKill(makeKill({ killedAt: 3000, victimIgn: 'C', killerIgn: 'Z' }));
    const recent = getRecent({ guildId: GUILD, limit: 10 });
    expect(recent.map((r) => r.victimIgn)).toEqual(['C', 'B', 'A']);
  });

  it('filters by ign (matches either victim or killer)', () => {
    insertKill(makeKill({ victimIgn: 'Alice', killerIgn: 'Bob' }));
    insertKill(makeKill({ victimIgn: 'Bob', killerIgn: 'Alice' }));
    insertKill(makeKill({ victimIgn: 'Charlie', killerIgn: 'Dave' }));
    const recent = getRecent({ guildId: GUILD, ign: 'Alice' });
    expect(recent).toHaveLength(2);
  });
});

// ──────────── repository: stats ────────────

describe('killfeed repository: stats', () => {
  it('computes kills/deaths/kd for a player', () => {
    insertKill(makeKill({ victimIgn: 'Alice', killerIgn: 'Bob' })); // death
    insertKill(makeKill({ victimIgn: 'Alice', killerIgn: 'Charlie' })); // death
    insertKill(makeKill({ victimIgn: 'Bob', killerIgn: 'Alice' })); // kill
    const s = getStats({ guildId: GUILD, ign: 'Alice' });
    expect(s.kills).toBe(1);
    expect(s.deaths).toBe(2);
    expect(s.kd).toBe(0.5);
  });

  it('returns Infinity-safe kd when deaths = 0', () => {
    insertKill(makeKill({ victimIgn: 'Bob', killerIgn: 'Alice' }));
    const s = getStats({ guildId: GUILD, ign: 'Alice' });
    expect(s.kd).toBe(1); // kills (1) when no deaths
  });

  it('reports top killers and top victims', () => {
    insertKill(makeKill({ victimIgn: 'Alice', killerIgn: 'Bob' }));
    insertKill(makeKill({ victimIgn: 'Alice', killerIgn: 'Bob' }));
    insertKill(makeKill({ victimIgn: 'Alice', killerIgn: 'Charlie' }));
    insertKill(makeKill({ victimIgn: 'Dave', killerIgn: 'Alice' }));
    insertKill(makeKill({ victimIgn: 'Eve', killerIgn: 'Alice' }));
    const s = getStats({ guildId: GUILD, ign: 'Alice' });
    expect(s.topKillers[0]).toEqual({ ign: 'Bob', count: 2 });
    expect(s.topVictims.map((v) => v.ign)).toEqual(['Dave', 'Eve']);
  });
});

// ──────────── repository: top leaderboard ────────────

describe('killfeed repository: top leaderboard', () => {
  beforeEach(() => {
    insertKill(makeKill({ victimIgn: 'A', killerIgn: 'B' }));
    insertKill(makeKill({ victimIgn: 'A', killerIgn: 'B' }));
    insertKill(makeKill({ victimIgn: 'A', killerIgn: 'C' }));
    insertKill(makeKill({ victimIgn: 'B', killerIgn: 'A' }));
  });

  it('sorts by kills descending', () => {
    const top = getTop({ guildId: GUILD, sort: 'kills', limit: 10 });
    expect(top[0].ign).toBe('B');
    expect(top[0].kills).toBe(2);
  });

  it('sorts by deaths descending', () => {
    const top = getTop({ guildId: GUILD, sort: 'deaths', limit: 10 });
    expect(top[0].ign).toBe('A');
    expect(top[0].deaths).toBe(3);
  });

  it('sorts by kd descending', () => {
    const top = getTop({ guildId: GUILD, sort: 'kd', limit: 10 });
    // B: 2 kills / 1 death = 2.0; A: 1 kill / 3 deaths = 0.33
    expect(top[0].ign).toBe('B');
    expect(top[0].kd).toBe(2);
  });
});

// ──────────── repository: matchup ────────────

describe('killfeed repository: matchup', () => {
  it('returns head-to-head counts between two players', () => {
    insertKill(makeKill({ victimIgn: 'A', killerIgn: 'B' }));
    insertKill(makeKill({ victimIgn: 'A', killerIgn: 'B' }));
    insertKill(makeKill({ victimIgn: 'B', killerIgn: 'A' }));
    const m = getMatchup({ guildId: GUILD, ignA: 'A', ignB: 'B' });
    expect(m.aKilledB).toBe(1);
    expect(m.bKilledA).toBe(2);
    expect(m.encounters).toBe(3);
  });
});

// ──────────── repository: optin CRUD ────────────

describe('killfeed repository: optin', () => {
  it('returns null when no optin row exists (default = disabled)', () => {
    expect(getOptin(GUILD, SERVER)).toBeNull();
    expect(getEffectiveOptin(GUILD, SERVER)).toBeNull();
  });

  it('enableOptin creates a row with defaults pvp=1, pve_*=0', () => {
    const o = enableOptin(GUILD, SERVER);
    expect(o.enabled).toBe(true);
    expect(o.pvp).toBe(true);
    expect(o.pveNpc).toBe(false);
    expect(o.pveEntity).toBe(false);
    expect(o.pveNatural).toBe(false);
  });

  it('enableOptin is idempotent (re-enable preserves config)', () => {
    enableOptin(GUILD, SERVER);
    patchOptin(GUILD, SERVER, { pveNpc: true });
    enableOptin(GUILD, SERVER); // re-enable
    const o = getOptin(GUILD, SERVER);
    expect(o?.pveNpc).toBe(true); // preserved
  });

  it('disableOptin removes the row and returns true', () => {
    enableOptin(GUILD, SERVER);
    expect(disableOptin(GUILD, SERVER)).toBe(true);
    expect(disableOptin(GUILD, SERVER)).toBe(false);
  });

  it('patchOptin flips individual flags', () => {
    enableOptin(GUILD, SERVER);
    patchOptin(GUILD, SERVER, { pveNpc: true, pveNatural: true });
    const o = getOptin(GUILD, SERVER);
    expect(o?.pveNpc).toBe(true);
    expect(o?.pveNatural).toBe(true);
    expect(o?.pveEntity).toBe(false);
  });

  it('patchOptin returns null when the row does not exist', () => {
    expect(patchOptin(GUILD, SERVER, { pvp: false })).toBeNull();
  });

  it('listOptins returns every server in the guild', () => {
    const db = getDatabase();
    db.prepare(
      'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('second', GUILD, 'Second', '127.0.0.1', 28001, 'pw');
    enableOptin(GUILD, SERVER);
    enableOptin(GUILD, 'second');
    const list = listOptins(GUILD);
    expect(list).toHaveLength(2);
  });
});

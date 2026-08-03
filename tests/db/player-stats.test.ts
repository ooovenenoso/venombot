/**
 * Tests for the player_stats repository (kill/death tally + K/D ratio).
 *
 * Stats are session-scoped: the row is created on the first event that
 * touches a player. Subsequent applyDelta() calls increment kills /
 * deaths and recompute the ratio. The repository is idempotent across
 * callers as long as the Node process is single-threaded (which it
 * is for the Discord bot).
 */
import { describe, it, beforeEach, expect } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  applyDelta,
  buildPlayerKey,
  formatKd,
  getStats,
  type PlayerStatsRow,
} from '~/db/repositories/player-stats.js';

const GUILD = '123456789012345678';
const SERVER = 'test-srv';
const TEST_DB = '/tmp/rb-player-stats-test.sqlite';

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  const db = initDatabase(TEST_DB);
  runMigrations(db);
  db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
  db.prepare(
    'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(SERVER, GUILD, 'Srv', '127.0.0.1', 28000, 'pw');
});

describe('buildPlayerKey', () => {
  it('prefers steamId over ign when steamId is present', () => {
    const k = buildPlayerKey({ steamId: '76561198000000000', ign: 'Alice' });
    expect(k.playerKey).toBe('76561198000000000');
    expect(k.playerKind).toBe('steam');
  });

  it('falls back to ign when steamId is null', () => {
    const k = buildPlayerKey({ steamId: null, ign: 'Alice' });
    expect(k.playerKey).toBe('Alice');
    expect(k.playerKind).toBe('ign');
  });

  it('falls back to ign when steamId is empty string', () => {
    const k = buildPlayerKey({ steamId: '', ign: 'Alice' });
    expect(k.playerKey).toBe('Alice');
    expect(k.playerKind).toBe('ign');
  });
});

describe('formatKd', () => {
  it('renders decimals with one digit', () => {
    expect(formatKd(0)).toBe('0.0');
    expect(formatKd(0.5)).toBe('0.5');
    expect(formatKd(1)).toBe('1.0');
    expect(formatKd(2.5)).toBe('2.5');
  });
  it('returns 0.0 for negative or non-finite values', () => {
    expect(formatKd(-1)).toBe('0.0');
    expect(formatKd(NaN)).toBe('0.0');
    expect(formatKd(Infinity)).toBe('0.0');
  });
});

describe('applyDelta — PvP flow', () => {
  it('first death for Alice: kills=0, deaths=1, kd=0.0', () => {
    const row = applyDelta(initDatabase(TEST_DB), {
      guildId: GUILD,
      serverId: SERVER,
      playerKey: 'Alice',
      playerKind: 'ign',
      ign: 'Alice',
      killsDelta: 0,
      deathsDelta: 1,
      nowMs: 1700000000000,
    });
    expect(row.kills).toBe(0);
    expect(row.deaths).toBe(1);
    expect(row.kd_ratio).toBe(0);
    expect(row.last_seen_at).toBe(1700000000000);
  });

  it('first kill for Bob: kills=1, deaths=0, kd=1.0 (1 / max(0, 1))', () => {
    const row = applyDelta(initDatabase(TEST_DB), {
      guildId: GUILD,
      serverId: SERVER,
      playerKey: 'Bob',
      playerKind: 'ign',
      ign: 'Bob',
      killsDelta: 1,
      deathsDelta: 0,
      nowMs: 1700000000000,
    });
    expect(row.kills).toBe(1);
    expect(row.deaths).toBe(0);
    expect(row.kd_ratio).toBe(1);
  });

  it('Alice gets a kill after her first death: kills=1, deaths=1, kd=1.0', () => {
    const db = initDatabase(TEST_DB);
    applyDelta(db, {
      guildId: GUILD,
      serverId: SERVER,
      playerKey: 'Alice',
      playerKind: 'ign',
      ign: 'Alice',
      killsDelta: 0,
      deathsDelta: 1,
      nowMs: 1700000000000,
    });
    const row = applyDelta(db, {
      guildId: GUILD,
      serverId: SERVER,
      playerKey: 'Alice',
      playerKind: 'ign',
      ign: 'Alice',
      killsDelta: 1,
      deathsDelta: 0,
      nowMs: 1700000001000,
    });
    expect(row.kills).toBe(1);
    expect(row.deaths).toBe(1);
    expect(row.kd_ratio).toBe(1);
  });

  it('Bob with 3 kills and 1 death: kd = 3.0', () => {
    const db = initDatabase(TEST_DB);
    for (let i = 0; i < 3; i++) {
      applyDelta(db, {
        guildId: GUILD,
        serverId: SERVER,
        playerKey: 'Bob',
        playerKind: 'ign',
        ign: 'Bob',
        killsDelta: 1,
        deathsDelta: 0,
        nowMs: 1700000000000 + i * 1000,
      });
    }
    applyDelta(db, {
      guildId: GUILD,
      serverId: SERVER,
      playerKey: 'Bob',
      playerKind: 'ign',
      ign: 'Bob',
      killsDelta: 0,
      deathsDelta: 1,
      nowMs: 1700000004000,
    });
    const row = getStats(db, { serverId: SERVER, playerKey: 'Bob' });
    expect(row?.kills).toBe(3);
    expect(row?.deaths).toBe(1);
    expect(row?.kd_ratio).toBe(3);
  });

  it('isolates rows by player key (steam vs ign)', () => {
    const db = initDatabase(TEST_DB);
    applyDelta(db, {
      guildId: GUILD,
      serverId: SERVER,
      playerKey: '76561198000000001',
      playerKind: 'steam',
      ign: 'Alice',
      killsDelta: 5,
      deathsDelta: 0,
      nowMs: 1700000000000,
    });
    applyDelta(db, {
      guildId: GUILD,
      serverId: SERVER,
      playerKey: 'Alice',
      playerKind: 'ign',
      ign: 'Alice',
      killsDelta: 0,
      deathsDelta: 3,
      nowMs: 1700000000000,
    });
    const steam = getStats(db, {
      serverId: SERVER,
      playerKey: '76561198000000001',
    });
    const ign = getStats(db, { serverId: SERVER, playerKey: 'Alice' });
    expect(steam?.kills).toBe(5);
    expect(ign?.deaths).toBe(3);
  });
});
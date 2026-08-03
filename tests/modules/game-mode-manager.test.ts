import { beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  createGame, getGame, listGames, updateGame, setGameEnabled,
} from '~/db/repositories/game-modes.js';
import {
  parseCoordinates, canonicalCoordinates, GameRuntime, GAME_QUICKCHATS,
} from '~/modules/game-modes/runtime.js';

const DB = '/tmp/rb-games-test.sqlite';
const GUILD = '123456789012345678';

beforeEach(() => {
  closeDatabase();
  if (existsSync(DB)) unlinkSync(DB);
  runMigrations(initDatabase(DB));
  getDatabase().prepare('INSERT INTO tenants(guild_id,display_name) VALUES(?,?)').run(GUILD, 'g');
});

describe('game mode persistence and coordinates', () => {
  it('parses printpos-like coordinates and emits canonical no-space xyz', () => {
    expect(parseCoordinates('Position: ( 12.5, -3, 99.25 )')).toEqual({ x: 12.5, y: -3, z: 99.25 });
    expect(canonicalCoordinates({ x: 12.5, y: -3, z: 99.25 })).toBe('12.5,-3,99.25');
    expect(() => parseCoordinates('not coordinates')).toThrow(/coordinates/i);
  });

  it('roundtrips admin-defined external kit names and configuration', () => {
    const id = createGame({ guildId: GUILD, serverId: 'main', name: 'Arena', mode: 'FFA', kitName: 'arena_kit', scoreLimit: 10, createdBy: 'admin' });
    expect(getGame(id)).toMatchObject({ name: 'Arena', mode: 'FFA', kitName: 'arena_kit', enabled: false });
    updateGame(id, { spawnA: '1,2,3', spawnB: '4,5,6', mode: 'TDM', kitName: 'tdm_external' });
    setGameEnabled(id, true);
    expect(listGames(GUILD, 'main')).toHaveLength(1);
    expect(getGame(id)).toMatchObject({ mode: 'TDM', spawnA: '1,2,3', spawnB: '4,5,6', enabled: true });
  });
});

describe('GameRuntime', () => {
  it('uses fixed, reserved quickchats', () => {
    expect(GAME_QUICKCHATS).toEqual({ join: 'NEED_Wood', leave: 'HAVE_Scrap', confirm: 'RESPONSES_Yes', cancel: 'RESPONSES_No' });
  });

  it('runs FFA lobby confirmation, scoring and winner', () => {
    const rt = new GameRuntime({ id: 1, mode: 'FFA', scoreLimit: 2 });
    expect(rt.openLobby()).toEqual(expect.objectContaining({ kind: 'lobby' }));
    rt.quickChat('NEED_Wood', 'Alice'); rt.quickChat('RESPONSES_Yes', 'Alice');
    rt.quickChat('NEED_Wood', 'Bob'); rt.quickChat('RESPONSES_Yes', 'Bob');
    expect(rt.start()).toEqual(expect.objectContaining({ kind: 'start', players: ['Alice', 'Bob'] }));
    expect(rt.kill('Alice', 'Bob', 'Player')).toMatchObject({ kind: 'score', score: 1 });
    expect(rt.kill('Alice', 'Bob', 'Player')).toMatchObject({ kind: 'winner', winner: 'Alice' });
  });

  it('balances TDM teams and ignores non-player, self and friendly kills', () => {
    const rt = new GameRuntime({ id: 2, mode: 'TDM', scoreLimit: 1 }); rt.openLobby();
    for (const p of ['A','B','C','D']) { rt.quickChat('NEED_Wood', p); rt.quickChat('RESPONSES_Yes', p); }
    const start = rt.start();
    expect(start.kind).toBe('start');
    if (start.kind !== 'start') return;
    expect(Math.abs(start.teams.red.length - start.teams.blue.length)).toBeLessThanOrEqual(1);
    expect(rt.kill('A', 'A', 'Player').kind).toBe('ignored');
    expect(rt.kill('A', 'Bear', 'Npc').kind).toBe('ignored');
    const teammate = start.teams.red[0]; const teammate2 = start.teams.red[1];
    if (teammate && teammate2) expect(rt.kill(teammate, teammate2, 'Player').kind).toBe('ignored');
    const killer = start.teams.red[0]; const victim = start.teams.blue[0];
    expect(rt.kill(killer, victim, 'Player')).toMatchObject({ kind: 'winner', winner: 'red' });
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  addArenaSpawn,
  createArena,
  createGame,
  listArenaSpawns,
  listEnabledGames,
  setGameEnabled,
} from '~/db/repositories/game-modes.js';

const commands: string[] = [];
vi.mock('~/modules/command-queue.js', () => ({
  enqueueCommand: ({ cmd }: { cmd: string }) => commands.push(cmd),
}));
import { GameModeManager } from '~/modules/game-modes/manager.js';

const DB = '/tmp/rb-games-multi.sqlite';
const GUILD = 'g';

beforeEach(() => {
  commands.length = 0;
  closeDatabase();
  if (existsSync(DB)) unlinkSync(DB);
  const db = initDatabase(DB);
  runMigrations(db);
  db.prepare('INSERT INTO tenants(guild_id,display_name) VALUES(?,?)').run(GUILD, 'Guild');
});

describe('reusable game arenas', () => {
  it('attaches multiple reusable spawn points to one arena', () => {
    const arenaId = createArena({ guildId: GUILD, serverId: 'main', name: 'Airfield', createdBy: 'admin' });
    addArenaSpawn({ arenaId, team: 'A', coordinates: '1,2,3' });
    addArenaSpawn({ arenaId, team: 'A', coordinates: '4,5,6' });
    addArenaSpawn({ arenaId, team: 'B', coordinates: '7,8,9' });
    expect(listArenaSpawns(arenaId).map((spawn) => [spawn.team, spawn.coordinates])).toEqual([
      ['A', '1,2,3'],
      ['A', '4,5,6'],
      ['B', '7,8,9'],
    ]);
  });

  it('allows multiple enabled modes when their join quickchats differ', () => {
    const common = { guildId: GUILD, serverId: 'main', mode: 'FFA' as const, kitName: 'kit', scoreLimit: 10, createdBy: 'admin' };
    const first = createGame({ ...common, name: 'Arena 1', joinQuickchat: 'NEED_Wood' });
    const second = createGame({ ...common, name: 'Arena 2', joinQuickchat: 'NEED_Stone' });
    setGameEnabled(first, true);
    setGameEnabled(second, true);
    expect(listEnabledGames(GUILD, 'main')).toHaveLength(2);
  });
});

describe('multiple concurrent lobbies', () => {
  it('routes each unique join quickchat and shared confirmation to the correct lobby', () => {
    const manager = new GameModeManager();
    const base = {
      guildId: GUILD,
      serverId: 'main',
      mode: 'FFA' as const,
      kitName: 'kit',
      scoreLimit: 10,
      enabled: true,
      spawnA: '1,2,3',
      spawnB: null,
      arenaId: null,
      createdBy: 'admin',
      lobbyOpen: false,
    };
    manager.activate({ ...base, id: 1, name: 'Wood Arena', joinQuickchat: 'NEED_Wood' });
    manager.activate({ ...base, id: 2, name: 'Stone Arena', joinQuickchat: 'NEED_Stone' });
    manager.openLobby(GUILD, 'main', 1);
    manager.openLobby(GUILD, 'main', 2);

    manager.quickChat(GUILD, 'main', { message: 'NEED_Wood', player: { ign: 'Alice' } });
    manager.quickChat(GUILD, 'main', { message: 'RESPONSES_Yes', player: { ign: 'Alice' } });
    manager.quickChat(GUILD, 'main', { message: 'NEED_Stone', player: { ign: 'Bob' } });
    manager.quickChat(GUILD, 'main', { message: 'RESPONSES_Yes', player: { ign: 'Bob' } });

    expect(manager.status(GUILD, 'main', 1)?.players).toEqual(['Alice']);
    expect(manager.status(GUILD, 'main', 2)?.players).toEqual(['Bob']);
  });
});

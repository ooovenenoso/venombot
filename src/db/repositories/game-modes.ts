import { getDatabase } from '../connection.js';

export type GameMode = 'FFA' | 'TDM';
export const UNLIMITED_SCORE = 2_147_483_647;
export type GameRow = {
  id: number;
  guildId: string;
  serverId: string;
  name: string;
  mode: GameMode;
  kitName: string;
  scoreLimit: number;
  enabled: boolean;
  spawnA: string | null;
  spawnB: string | null;
  arenaId: number | null;
  joinQuickchat: string;
  createdBy: string;
  lobbyOpen: boolean;
};
export type CreateGameInput = {
  guildId: string;
  serverId: string;
  name: string;
  mode: GameMode;
  kitName: string;
  scoreLimit: number;
  createdBy: string;
  arenaId?: number | null;
  joinQuickchat?: string;
};
export type GamePatch = Partial<
  Pick<GameRow, 'name' | 'mode' | 'kitName' | 'scoreLimit' | 'spawnA' | 'spawnB' | 'arenaId' | 'joinQuickchat'>
>;
export type ArenaRow = {
  id: number;
  guildId: string;
  serverId: string;
  name: string;
  createdBy: string;
  mapUrl: string | null;
};
const mapArenaRow = (row: any): ArenaRow => ({
  id: row.id,
  guildId: row.guild_id,
  serverId: row.server_id,
  name: row.name,
  createdBy: row.created_by,
  mapUrl: row.map_url ?? null,
});
export type ArenaSpawnRow = {
  id: number;
  arenaId: number;
  team: 'A' | 'B';
  coordinates: string;
  ordinal: number;
};

const mapGame = (row: any): GameRow => ({
  id: row.id,
  guildId: row.guild_id,
  serverId: row.server_id,
  name: row.name,
  mode: row.mode,
  kitName: row.kit_name,
  scoreLimit: row.score_limit,
  enabled: row.enabled === 1,
  spawnA: row.spawn_a ?? null,
  spawnB: row.spawn_b ?? null,
  arenaId: row.arena_id ?? null,
  joinQuickchat: row.join_quickchat ?? 'NEED_Wood',
  createdBy: row.created_by,
  lobbyOpen: row.lobby_open === 1,
});
const mapArena = (row: any): ArenaRow => mapArenaRow(row);
const mapSpawn = (row: any): ArenaSpawnRow => ({
  id: row.id,
  arenaId: row.arena_id,
  team: row.team,
  coordinates: row.coordinates,
  ordinal: row.ordinal,
});

export function createGame(input: CreateGameInput): number {
  return getDatabase()
    .prepare(`INSERT INTO game_modes
      (guild_id,server_id,name,mode,kit_name,score_limit,arena_id,join_quickchat,created_by)
      VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(
      input.guildId,
      input.serverId,
      input.name,
      input.mode,
      input.kitName,
      input.scoreLimit,
      input.arenaId ?? null,
      input.joinQuickchat ?? 'NEED_Wood',
      input.createdBy,
    ).lastInsertRowid as number;
}

export function getGame(id: number): GameRow | null {
  const row = getDatabase().prepare('SELECT * FROM game_modes WHERE id=?').get(id);
  return row ? mapGame(row) : null;
}

export function listGames(guildId: string, serverId?: string): GameRow[] {
  const rows = serverId
    ? getDatabase()
        .prepare('SELECT * FROM game_modes WHERE guild_id=? AND server_id=? ORDER BY id')
        .all(guildId, serverId)
    : getDatabase()
        .prepare('SELECT * FROM game_modes WHERE guild_id=? ORDER BY server_id,id')
        .all(guildId);
  return rows.map(mapGame);
}

export function updateGame(id: number, patch: GamePatch): GameRow | null {
  const current = getGame(id);
  if (!current) return null;
  getDatabase()
    .prepare(`UPDATE game_modes SET
      name=?,mode=?,kit_name=?,score_limit=?,spawn_a=?,spawn_b=?,arena_id=?,join_quickchat=?,updated_at=datetime('now')
      WHERE id=?`)
    .run(
      patch.name ?? current.name,
      patch.mode ?? current.mode,
      patch.kitName ?? current.kitName,
      patch.scoreLimit ?? current.scoreLimit,
      patch.spawnA === undefined ? current.spawnA : patch.spawnA,
      patch.spawnB === undefined ? current.spawnB : patch.spawnB,
      patch.arenaId === undefined ? current.arenaId : patch.arenaId,
      patch.joinQuickchat ?? current.joinQuickchat,
      id,
    );
  return getGame(id);
}

export function setGameEnabled(id: number, enabled: boolean): GameRow | null {
  if (!getGame(id)) return null;
  getDatabase()
    .prepare("UPDATE game_modes SET enabled=?,updated_at=datetime('now') WHERE id=?")
    .run(enabled ? 1 : 0, id);
  return getGame(id);
}

export function setGameLobbyOpen(id: number, lobbyOpen: boolean): GameRow | null {
  if (!getGame(id)) return null;
  getDatabase()
    .prepare("UPDATE game_modes SET lobby_open=?,updated_at=datetime('now') WHERE id=?")
    .run(lobbyOpen ? 1 : 0, id);
  return getGame(id);
}

export function getEnabledGame(guildId: string, serverId: string): GameRow | null {
  return listEnabledGames(guildId, serverId)[0] ?? null;
}

export function listEnabledGames(guildId: string, serverId?: string): GameRow[] {
  const rows = serverId
    ? getDatabase()
        .prepare('SELECT * FROM game_modes WHERE guild_id=? AND server_id=? AND enabled=1 ORDER BY id')
        .all(guildId, serverId)
    : getDatabase()
        .prepare('SELECT * FROM game_modes WHERE guild_id=? AND enabled=1 ORDER BY server_id,id')
        .all(guildId);
  return rows.map(mapGame);
}

export function createArena(input: {
  guildId: string;
  serverId: string;
  name: string;
  createdBy: string;
}): number {
  return getDatabase()
    .prepare('INSERT INTO game_mode_arenas(guild_id,server_id,name,created_by) VALUES(?,?,?,?)')
    .run(input.guildId, input.serverId, input.name, input.createdBy).lastInsertRowid as number;
}

export function getArena(id: number): ArenaRow | null {
  const row = getDatabase().prepare('SELECT * FROM game_mode_arenas WHERE id=?').get(id);
  return row ? mapArena(row) : null;
}

export function listArenas(guildId: string, serverId?: string): ArenaRow[] {
  const rows = serverId
    ? getDatabase()
        .prepare('SELECT * FROM game_mode_arenas WHERE guild_id=? AND server_id=? ORDER BY name,id')
        .all(guildId, serverId)
    : getDatabase()
        .prepare('SELECT * FROM game_mode_arenas WHERE guild_id=? ORDER BY server_id,name,id')
        .all(guildId);
  return rows.map(mapArenaRow);
}

export function setArenaMapUrl(arenaId: number, mapUrl: string | null): void {
  getDatabase().prepare('UPDATE game_mode_arenas SET map_url=? WHERE id=?').run(mapUrl, arenaId);
}

export function addArenaSpawn(input: {
  arenaId: number;
  team: 'A' | 'B';
  coordinates: string;
}): number {
  const ordinal = (
    getDatabase()
      .prepare('SELECT COALESCE(MAX(ordinal),-1)+1 AS next FROM game_mode_spawns WHERE arena_id=? AND team=?')
      .get(input.arenaId, input.team) as { next: number }
  ).next;
  return getDatabase()
    .prepare('INSERT INTO game_mode_spawns(arena_id,team,coordinates,ordinal) VALUES(?,?,?,?)')
    .run(input.arenaId, input.team, input.coordinates, ordinal).lastInsertRowid as number;
}

export function listArenaSpawns(arenaId: number, team?: 'A' | 'B'): ArenaSpawnRow[] {
  const rows = team
    ? getDatabase()
        .prepare('SELECT * FROM game_mode_spawns WHERE arena_id=? AND team=? ORDER BY ordinal,id')
        .all(arenaId, team)
    : getDatabase()
        .prepare('SELECT * FROM game_mode_spawns WHERE arena_id=? ORDER BY team,ordinal,id')
        .all(arenaId);
  return rows.map(mapSpawn);
}

export function setGameForum(guildId: string, channelId: string): void {
  getDatabase().prepare(`INSERT INTO game_mode_forums(guild_id,channel_id,updated_at)
    VALUES(?,?,datetime('now')) ON CONFLICT(guild_id) DO UPDATE SET
    channel_id=excluded.channel_id,updated_at=datetime('now')`).run(guildId, channelId);
}
export function getGameForum(guildId: string): string | null {
  return (getDatabase().prepare('SELECT channel_id FROM game_mode_forums WHERE guild_id=?')
    .get(guildId) as { channel_id: string } | undefined)?.channel_id ?? null;
}
export function getGameForumPost(gameId: number): { threadId: string; messageId: string } | null {
  const row = getDatabase().prepare('SELECT thread_id,message_id FROM game_mode_forum_posts WHERE game_id=?')
    .get(gameId) as { thread_id: string; message_id: string } | undefined;
  return row ? { threadId: row.thread_id, messageId: row.message_id } : null;
}
export function setGameForumPost(gameId: number, threadId: string, messageId: string): void {
  getDatabase().prepare(`INSERT INTO game_mode_forum_posts(game_id,thread_id,message_id,updated_at)
    VALUES(?,?,?,datetime('now')) ON CONFLICT(game_id) DO UPDATE SET
    thread_id=excluded.thread_id,message_id=excluded.message_id,updated_at=datetime('now')`)
    .run(gameId, threadId, messageId);
}

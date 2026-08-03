/**
 * Repository for the killfeed module.
 *
 *   - `killfeed` table: full log of every PlayerKill (unfiltered).
 *   - `killfeed_optin` table: per-server master switch + 4 pvp/pve flags.
 *
 * The DB always gets a row, regardless of the opt-in flags. The flags
 * only control the forward to the game server (RCE `say`) and the
 * Discord receiver line; queries and stats read the full table.
 */
import { getDatabase } from '../../db/connection.js';

export type KillType = 'Player' | 'Npc' | 'Entity' | 'Natural';

export type KillRow = {
  guildId: string;
  serverId: string;
  killedAt: number; // unix ms
  victimIgn: string;
  victimType: KillType;
  victimId: string | null;
  victimDiscordId: string | null;
  victimDiscordTag: string | null;
  killerIgn: string;
  killerType: KillType;
  killerId: string | null;
  killerDiscordId: string | null;
  killerDiscordTag: string | null;
};

export type KillEntry = KillRow & { id: number };

export type Optin = {
  guildId: string;
  serverId: string;
  enabled: boolean;
  pvp: boolean;
  pveNpc: boolean;
  pveEntity: boolean;
  pveNatural: boolean;
};

export type OptinPatch = {
  enabled?: boolean;
  pvp?: boolean;
  pveNpc?: boolean;
  pveEntity?: boolean;
  pveNatural?: boolean;
};

// ──────────── killfeed table ────────────

export function insertKill(row: KillRow): void {
  getDatabase()
    .prepare(
      `INSERT INTO killfeed
         (guild_id, server_id, killed_at,
          victim_ign, victim_type, victim_id, victim_discord_id, victim_discord_tag,
          killer_ign, killer_type, killer_id, killer_discord_id, killer_discord_tag)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.guildId,
      row.serverId,
      row.killedAt,
      row.victimIgn,
      row.victimType,
      row.victimId,
      row.victimDiscordId,
      row.victimDiscordTag,
      row.killerIgn,
      row.killerType,
      row.killerId,
      row.killerDiscordId,
      row.killerDiscordTag,
    );
}

export function getKillById(id: number): KillEntry | undefined {
  const r = getDatabase()
    .prepare('SELECT * FROM killfeed WHERE id=?')
    .get(id) as Record<string, unknown> | undefined;
  return r ? rowToEntry(r) : undefined;
}

export type RecentOpts = {
  guildId: string;
  serverId?: string;
  ign?: string;
  sinceMs?: number;
  limit?: number;
};

export function getRecent(opts: RecentOpts): KillEntry[] {
  const where: string[] = ['guild_id=?'];
  const params: unknown[] = [opts.guildId];
  if (opts.serverId) {
    where.push('server_id=?');
    params.push(opts.serverId);
  }
  if (opts.sinceMs !== undefined) {
    where.push('killed_at>=?');
    params.push(opts.sinceMs);
  }
  if (opts.ign) {
    where.push('(victim_ign=? OR killer_ign=?)');
    params.push(opts.ign, opts.ign);
  }
  const limit = Math.max(1, Math.min(opts.limit ?? 25, 100));
  const rows = getDatabase()
    .prepare(
      `SELECT * FROM killfeed WHERE ${where.join(' AND ')} ORDER BY killed_at DESC LIMIT ${limit}`,
    )
    .all(...params) as Array<Record<string, unknown>>;
  return rows.map(rowToEntry);
}

export type PlayerStats = {
  ign: string;
  kills: number;
  deaths: number;
  kd: number;
  // Top killers of this player (by killer_ign) — top 5
  topKillers: Array<{ ign: string; count: number }>;
  // Top victims of this player (who they killed) — top 5
  topVictims: Array<{ ign: string; count: number }>;
};

export function getStats(args: {
  guildId: string;
  serverId?: string;
  ign: string;
  sinceMs?: number;
}): PlayerStats {
  const where: string[] = ['guild_id=?', 'victim_ign=?'];
  const params: unknown[] = [args.guildId, args.ign];
  if (args.serverId) {
    where.push('server_id=?');
    params.push(args.serverId);
  }
  if (args.sinceMs !== undefined) {
    where.push('killed_at>=?');
    params.push(args.sinceMs);
  }
  const db = getDatabase();
  const deaths = (
    db
      .prepare(`SELECT COUNT(*) AS c FROM killfeed WHERE ${where.join(' AND ')}`)
      .get(...params) as { c: number }
  ).c;

  const whereK = ['guild_id=?', 'killer_ign=?'];
  const paramsK: unknown[] = [args.guildId, args.ign];
  if (args.serverId) {
    whereK.push('server_id=?');
    paramsK.push(args.serverId);
  }
  if (args.sinceMs !== undefined) {
    whereK.push('killed_at>=?');
    paramsK.push(args.sinceMs);
  }
  const kills = (
    db
      .prepare(`SELECT COUNT(*) AS c FROM killfeed WHERE ${whereK.join(' AND ')}`)
      .get(...paramsK) as { c: number }
  ).c;

  const topKillers = db
    .prepare(
      `SELECT killer_ign AS ign, COUNT(*) AS c
       FROM killfeed
       WHERE ${where.join(' AND ')}
       GROUP BY killer_ign
       ORDER BY c DESC, killer_ign ASC
       LIMIT 5`,
    )
    .all(...params) as Array<{ ign: string; c: number }>;
  const topVictims = db
    .prepare(
      `SELECT victim_ign AS ign, COUNT(*) AS c
       FROM killfeed
       WHERE ${whereK.join(' AND ')}
       GROUP BY victim_ign
       ORDER BY c DESC, victim_ign ASC
       LIMIT 5`,
    )
    .all(...paramsK) as Array<{ ign: string; c: number }>;

  return {
    ign: args.ign,
    kills,
    deaths,
    kd: deaths === 0 ? kills : Math.round((kills / deaths) * 100) / 100,
    topKillers: topKillers.map((r) => ({ ign: r.ign, count: r.c })),
    topVictims: topVictims.map((r) => ({ ign: r.ign, count: r.c })),
  };
}

export type LeaderboardSort = 'kills' | 'deaths' | 'kd';

export function getTop(args: {
  guildId: string;
  serverId?: string;
  sinceMs?: number;
  sort: LeaderboardSort;
  limit: number;
}): Array<{ ign: string; kills: number; deaths: number; kd: number }> {
  const lim = Math.max(1, Math.min(args.limit, 50));
  const baseWhere: string[] = ['guild_id=?'];
  const baseParams: unknown[] = [args.guildId];
  if (args.serverId) {
    baseWhere.push('server_id=?');
    baseParams.push(args.serverId);
  }
  if (args.sinceMs !== undefined) {
    baseWhere.push('killed_at>=?');
    baseParams.push(args.sinceMs);
  }
  const w = baseWhere.join(' AND ');

  // We aggregate kills/deaths per ign from two subqueries and join them.
  const sql = `
    WITH k AS (
      SELECT killer_ign AS ign, COUNT(*) AS c
      FROM killfeed WHERE ${w}
      GROUP BY killer_ign
    ),
    d AS (
      SELECT victim_ign AS ign, COUNT(*) AS c
      FROM killfeed WHERE ${w}
      GROUP BY victim_ign
    ),
    u AS (
      SELECT ign FROM k UNION SELECT ign FROM d
    )
    SELECT u.ign,
           COALESCE(k.c, 0) AS kills,
           COALESCE(d.c, 0) AS deaths,
           CASE WHEN COALESCE(d.c, 0) = 0
                THEN CAST(COALESCE(k.c, 0) AS REAL)
                ELSE ROUND(CAST(COALESCE(k.c, 0) AS REAL) / d.c, 2)
           END AS kd
    FROM u
    LEFT JOIN k ON k.ign = u.ign
    LEFT JOIN d ON d.ign = u.ign
    ORDER BY
      CASE ? WHEN 'kills'  THEN COALESCE(k.c, 0) END DESC,
      CASE ? WHEN 'deaths' THEN COALESCE(d.c, 0) END DESC,
      CASE ? WHEN 'kd'     THEN
        CASE WHEN COALESCE(d.c, 0) = 0
             THEN CAST(COALESCE(k.c, 0) AS REAL)
             ELSE CAST(COALESCE(k.c, 0) AS REAL) / d.c
        END
      END DESC,
      u.ign ASC
    LIMIT ${lim}
  `;
  // The SQL references baseParams twice (once in CTE `k`, once in `d`)
  // plus 3 sort markers in the ORDER BY CASE expressions.
  const rows = getDatabase()
    .prepare(sql)
    .all(...baseParams, ...baseParams, args.sort, args.sort, args.sort) as Array<{
    ign: string;
    kills: number;
    deaths: number;
    kd: number;
  }>;

  // Re-sort by the chosen key (SQL ordering by parameter is brittle).
  rows.sort((a, b) => {
    if (args.sort === 'kills') return b.kills - a.kills || a.ign.localeCompare(b.ign);
    if (args.sort === 'deaths') return b.deaths - a.deaths || a.ign.localeCompare(b.ign);
    return b.kd - a.kd || a.ign.localeCompare(b.ign);
  });
  return rows;
}

export function getMatchup(args: {
  guildId: string;
  serverId?: string;
  ignA: string;
  ignB: string;
  sinceMs?: number;
}): {
  aKilledB: number;
  bKilledA: number;
  encounters: number;
} {
  const where: string[] = ['guild_id=?'];
  const params: unknown[] = [args.guildId];
  if (args.serverId) {
    where.push('server_id=?');
    params.push(args.serverId);
  }
  if (args.sinceMs !== undefined) {
    where.push('killed_at>=?');
    params.push(args.sinceMs);
  }
  const w = where.join(' AND ');

  const aKilledB = (
    getDatabase()
      .prepare(`SELECT COUNT(*) AS c FROM killfeed WHERE ${w} AND killer_ign=? AND victim_ign=?`)
      .get(...params, args.ignA, args.ignB) as { c: number }
  ).c;
  const bKilledA = (
    getDatabase()
      .prepare(`SELECT COUNT(*) AS c FROM killfeed WHERE ${w} AND killer_ign=? AND victim_ign=?`)
      .get(...params, args.ignB, args.ignA) as { c: number }
  ).c;
  return { aKilledB, bKilledA, encounters: aKilledB + bKilledA };
}

// ──────────── killfeed_optin table ────────────

export function getOptin(guildId: string, serverId: string): Optin | null {
  const r = getDatabase()
    .prepare('SELECT * FROM killfeed_optin WHERE guild_id=? AND server_id=?')
    .get(guildId, serverId) as Record<string, unknown> | undefined;
  if (!r) return null;
  return rowToOptin(r);
}

/**
 * Returns the effective optin config. If the server has no optin row
 * (i.e. nobody called /killfeed-admin enable on it), the forward is
 * disabled — i.e. there is NO implicit "enabled" default. This keeps
 * the module opt-in only.
 */
export function getEffectiveOptin(guildId: string, serverId: string): Optin | null {
  return getOptin(guildId, serverId);
}

export function listOptins(guildId: string): Optin[] {
  const rows = getDatabase()
    .prepare('SELECT * FROM killfeed_optin WHERE guild_id=? ORDER BY server_id')
    .all(guildId) as Array<Record<string, unknown>>;
  return rows.map(rowToOptin);
}

export function enableOptin(guildId: string, serverId: string): Optin {
  getDatabase()
    .prepare(
      `INSERT INTO killfeed_optin
         (guild_id, server_id, enabled, pvp, pve_npc, pve_entity, pve_natural,
          created_at, updated_at)
       VALUES (?, ?, 1, 1, 0, 0, 0, datetime('now'), datetime('now'))
       ON CONFLICT(guild_id, server_id) DO UPDATE SET
         enabled = 1,
         updated_at = datetime('now')`,
    )
    .run(guildId, serverId);
  return getOptin(guildId, serverId)!;
}

export function disableOptin(guildId: string, serverId: string): boolean {
  const r = getDatabase()
    .prepare('DELETE FROM killfeed_optin WHERE guild_id=? AND server_id=?')
    .run(guildId, serverId);
  return r.changes > 0;
}

export function patchOptin(guildId: string, serverId: string, patch: OptinPatch): Optin | null {
  const current = getOptin(guildId, serverId);
  if (!current) return null;
  const enabled = patch.enabled === undefined ? current.enabled : patch.enabled;
  const pvp = patch.pvp === undefined ? current.pvp : patch.pvp;
  const pveNpc = patch.pveNpc === undefined ? current.pveNpc : patch.pveNpc;
  const pveEntity = patch.pveEntity === undefined ? current.pveEntity : patch.pveEntity;
  const pveNatural = patch.pveNatural === undefined ? current.pveNatural : patch.pveNatural;
  getDatabase()
    .prepare(
      `UPDATE killfeed_optin
       SET enabled=?, pvp=?, pve_npc=?, pve_entity=?, pve_natural=?,
           updated_at=datetime('now')
       WHERE guild_id=? AND server_id=?`,
    )
    .run(
      enabled ? 1 : 0,
      pvp ? 1 : 0,
      pveNpc ? 1 : 0,
      pveEntity ? 1 : 0,
      pveNatural ? 1 : 0,
      guildId,
      serverId,
    );
  return getOptin(guildId, serverId);
}

// ──────────── helpers ────────────

function rowToEntry(r: Record<string, unknown>): KillEntry {
  return {
    id: r.id as number,
    guildId: r.guild_id as string,
    serverId: r.server_id as string,
    killedAt: r.killed_at as number,
    victimIgn: r.victim_ign as string,
    victimType: r.victim_type as KillType,
    victimId: (r.victim_id as string | null) ?? null,
    victimDiscordId: (r.victim_discord_id as string | null) ?? null,
    victimDiscordTag: (r.victim_discord_tag as string | null) ?? null,
    killerIgn: r.killer_ign as string,
    killerType: r.killer_type as KillType,
    killerId: (r.killer_id as string | null) ?? null,
    killerDiscordId: (r.killer_discord_id as string | null) ?? null,
    killerDiscordTag: (r.killer_discord_tag as string | null) ?? null,
  };
}

function rowToOptin(r: Record<string, unknown>): Optin {
  return {
    guildId: r.guild_id as string,
    serverId: r.server_id as string,
    enabled: (r.enabled as number) === 1,
    pvp: (r.pvp as number) === 1,
    pveNpc: (r.pve_npc as number) === 1,
    pveEntity: (r.pve_entity as number) === 1,
    pveNatural: (r.pve_natural as number) === 1,
  };
}

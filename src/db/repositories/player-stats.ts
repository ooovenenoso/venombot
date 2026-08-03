/**
 * Repository for `player_stats`.
 *
 * Each row is a (serverId, playerKey) tally of kills / deaths since
 * the row was first created. The K/D ratio is recomputed on every
 * write so reads from the killfeed listener are O(1).
 *
 * `playerKey` is the gameserver-supplied SteamId when available,
 * falling back to the in-game name (ign) when the gameserver doesn't
 * expose one. We track `playerKind` so we know which it is, and
 * `ign` is the most recent display name we've seen for the player.
 *
 * Stats are session-scoped: they accumulate from the moment the row
 * is first created (which happens on the first PlayerKill event the
 * listener observes). They do NOT replay historical kills before the
 * bot started watching the server. If you need historical stats, pull
 * them from the gameserver's own stats DB (or wipe player_stats on
 * server reconnect).
 */
import type Database from 'better-sqlite3';

export type PlayerKind = 'steam' | 'ign';

export interface PlayerStatsRow {
  guild_id: string;
  server_id: string;
  player_key: string;
  player_kind: PlayerKind;
  ign: string;
  kills: number;
  deaths: number;
  kd_ratio: number;
  last_seen_at: number;
}

/**
 * Build the playerKey + playerKind for a participant.
 *
 * - steam id present  -> key = steamId,    kind = 'steam'
 * - steam id missing  -> key = ign,        kind = 'ign'
 *
 * The discriminator matters because if a player's steam id becomes
 * available later, we want to migrate the row (or merge), not start a
 * fresh one. For now we keep them separate: the same player could
 * have two rows under the two keying schemes until the steam id is
 * always present.
 */
export function buildPlayerKey(args: {
  steamId: string | null | undefined;
  ign: string;
}): { playerKey: string; playerKind: PlayerKind } {
  if (args.steamId && args.steamId.length > 0) {
    return { playerKey: args.steamId, playerKind: 'steam' };
  }
  return { playerKey: args.ign, playerKind: 'ign' };
}

/**
 * Apply a kill/death delta and return the new row. The K/D ratio is
 * recomputed as `kills / max(deaths, 1)`.
 *
 * `killsDelta` and `deathsDelta` are typically +/- 1 per kill event.
 * They are signed because the same row may receive the killer's
 * +1 (kills) and the victim's +1 (deaths) — these are separate
 * `applyDelta` calls on different rows.
 *
 * Idempotency note: this function is not idempotent on its own — two
 * concurrent calls for the same row could lose one of the updates
 * (last-write-wins on the SELECT-then-UPDATE). For a Discord bot
 * running on a single Node thread that's fine; if we ever fan out to
 * multiple workers we'd want a single UPDATE … SET kills = kills + ?
 * statement instead.
 */
export function applyDelta(
  db: Database.Database,
  args: {
    guildId: string;
    serverId: string;
    playerKey: string;
    playerKind: PlayerKind;
    ign: string;
    killsDelta: number;
    deathsDelta: number;
    nowMs: number;
  },
): PlayerStatsRow {
  const existing = db
    .prepare(
      'SELECT * FROM player_stats WHERE server_id=? AND player_key=?',
    )
    .get(args.serverId, args.playerKey) as PlayerStatsRow | undefined;

  const kills = (existing?.kills ?? 0) + args.killsDelta;
  const deaths = (existing?.deaths ?? 0) + args.deathsDelta;
  const kd = kills / Math.max(deaths, 1);
  const lastSeenAt = args.nowMs;

  db.prepare(
    `INSERT INTO player_stats
       (guild_id, server_id, player_key, player_kind, ign, kills, deaths, kd_ratio, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(server_id, player_key) DO UPDATE SET
       ign          = excluded.ign,
       kills        = excluded.kills,
       deaths       = excluded.deaths,
       kd_ratio     = excluded.kd_ratio,
       last_seen_at = excluded.last_seen_at`,
  ).run(
    args.guildId,
    args.serverId,
    args.playerKey,
    args.playerKind,
    args.ign,
    kills,
    deaths,
    kd,
    lastSeenAt,
  );

  return {
    guild_id: args.guildId,
    server_id: args.serverId,
    player_key: args.playerKey,
    player_kind: args.playerKind,
    ign: args.ign,
    kills,
    deaths,
    kd_ratio: kd,
    last_seen_at: lastSeenAt,
  };
}

/**
 * Look up the current row for a player. Returns `null` if the player
 * has never been recorded (no kill / death yet during this session).
 */
export function getStats(
  db: Database.Database,
  args: { serverId: string; playerKey: string },
): PlayerStatsRow | null {
  const row = db
    .prepare('SELECT * FROM player_stats WHERE server_id=? AND player_key=?')
    .get(args.serverId, args.playerKey) as PlayerStatsRow | undefined;
  return row ?? null;
}

/**
 * Format the K/D ratio as a one-decimal string (`"2.5"`, `"0.8"`,
 * `"1.0"`). Returns `"0.0"` for a freshly-created row that has only
 * seen the player's first death — that gives "0.0" and a first kill
 * bumps it to "0.5".
 */
export function formatKd(kd: number): string {
  if (!Number.isFinite(kd) || kd < 0) return '0.0';
  return kd.toFixed(1);
}
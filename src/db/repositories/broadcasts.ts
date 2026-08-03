/**
 * Repository for the `broadcasts` table.
 *
 * A broadcast is a recurring in-game `say` message the bot dispatches on
 * a fixed interval (in minutes). Rows are owned by a (guild, server) pair;
 * the actual dispatch is driven by the scheduler in the `broadcast` module,
 * not from this layer.
 *
 * Schema (see `db/migrations.ts`):
 *   id           INTEGER PK
 *   guild_id     TEXT    not null
 *   server_id    TEXT    not null
 *   message      TEXT    not null
 *   interval_min INTEGER not null (positive)
 *   enabled      INTEGER not null (0 / 1)
 *   created_by   TEXT    not null (discord user id)
 *   created_at   TEXT    default datetime('now')
 *   updated_at   TEXT    default datetime('now')
 *   last_sent_at INTEGER  — ms epoch, null until first send
 *
 * Concurrency note: sqlite handles writes serially so the scheduler can
 * call `markBroadcastSent()` without explicit locking. We rely on
 * prepared statements throughout for predictable perf at low scale.
 */
import { getDatabase } from '../connection.js';

export type BroadcastRow = {
  id: number;
  guildId: string;
  serverId: string;
  message: string;
  intervalMin: number;
  enabled: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastSentAt: number | null;
};

export type BroadcastInput = {
  guildId: string;
  serverId: string;
  message: string;
  intervalMin: number;
  createdBy: string;
};

export type BroadcastPatch = Partial<{
  message: string;
  intervalMin: number;
  enabled: boolean;
}>;

function rowToBroadcast(row: unknown): BroadcastRow {
  const r = row as Record<string, unknown>;
  return {
    id: r.id as number,
    guildId: r.guild_id as string,
    serverId: r.server_id as string,
    message: r.message as string,
    intervalMin: r.interval_min as number,
    enabled: (r.enabled as number) === 1,
    createdBy: r.created_by as string,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    lastSentAt: (r.last_sent_at as number | null) ?? null,
  };
}

/** Insert a new broadcast. Returns the row id. */
export function insertBroadcast(input: BroadcastInput): number {
  const db = getDatabase();
  const info = db
    .prepare(
      `INSERT INTO broadcasts
         (guild_id, server_id, message, interval_min, enabled,
          created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, datetime('now'), datetime('now'))`,
    )
    .run(
      input.guildId,
      input.serverId,
      input.message,
      input.intervalMin,
      input.createdBy,
    );
  return info.lastInsertRowid as number;
}

/** Look up a single broadcast by id. Returns null if missing. */
export function getBroadcastById(id: number): BroadcastRow | null {
  const db = getDatabase();
  const row = db
    .prepare('SELECT * FROM broadcasts WHERE id = ?')
    .get(id);
  return row ? rowToBroadcast(row) : null;
}

/** List every broadcast the guild has — used by /admin broadcast list. */
export function listBroadcasts(guildId: string): BroadcastRow[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM broadcasts
       WHERE guild_id = ?
       ORDER BY server_id, id`,
    )
    .all(guildId);
  return rows.map(rowToBroadcast);
}

/** List broadcasts scoped to a single server. */
export function listBroadcastsByServer(
  guildId: string,
  serverId: string,
): BroadcastRow[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM broadcasts
       WHERE guild_id = ? AND server_id = ?
       ORDER BY id`,
    )
    .all(guildId, serverId);
  return rows.map(rowToBroadcast);
}

/**
 * Every enabled broadcast. Called by the scheduler tick on every
 * interval (typically every 30s) so this is hot-path; we limit to
 * the columns the scheduler actually needs to keep the row small.
 *
 * `enabled = 1` is indexed via idx_broadcasts_active so this is a
 * cheap range scan even at scale.
 */
export function getActiveBroadcasts(): BroadcastRow[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM broadcasts WHERE enabled = 1 ORDER BY id`,
    )
    .all();
  return rows.map(rowToBroadcast);
}

/**
 * Patch the editable fields of a broadcast. Only the fields present
 * in `patch` are written. Returns the new row, or null if the id
 * doesn't exist.
 */
export function patchBroadcast(
  id: number,
  patch: BroadcastPatch,
): BroadcastRow | null {
  const db = getDatabase();
  const current = getBroadcastById(id);
  if (!current) return null;
  const message = patch.message ?? current.message;
  const intervalMin = patch.intervalMin ?? current.intervalMin;
  const enabled = patch.enabled === undefined ? current.enabled : patch.enabled;
  db.prepare(
    `UPDATE broadcasts
     SET message = ?, interval_min = ?, enabled = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(message, intervalMin, enabled ? 1 : 0, id);
  return getBroadcastById(id);
}

/** Remove a broadcast. Returns true if a row was deleted. */
export function deleteBroadcast(id: number): boolean {
  const db = getDatabase();
  const r = db
    .prepare('DELETE FROM broadcasts WHERE id = ?')
    .run(id);
  return r.changes > 0;
}

/**
 * Called by the scheduler immediately after a successful enqueueSay.
 * Stores `now` as ms epoch so the next tick can do a cheap
 * `now - last_sent_at >= interval_min * 60_000` check without
 * parsing iso8601 strings.
 *
 * Returns the new lastSentAt value, or null if the row is gone
 * (e.g. it was deleted between the tick and the enqueue).
 */
export function markBroadcastSent(id: number): number | null {
  const db = getDatabase();
  const now = Date.now();
  const r = db
    .prepare(
      `UPDATE broadcasts
       SET last_sent_at = ?, updated_at = datetime('now')
       WHERE id = ?`,
    )
    .run(now, id);
  return r.changes > 0 ? now : null;
}
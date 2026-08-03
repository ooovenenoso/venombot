import { getDatabase } from '../connection.js';

/**
 * Structured audit record. Both `actorId` (numeric Discord snowflake) and
 * `actorTag` (display name at time of action) are stored so logs remain
 * meaningful even if the user later changes their username.
 */
export interface AuditRecord {
  id: number;
  guildId: string;
  actorId: string;
  actorTag: string;
  action: string;
  target: string | null;
  details: string | null;
  ts: string;
}

export interface RecordAuditInput {
  guildId: string;
  actorId: string;
  actorTag: string;
  action: string;
  target?: string | null;
  details?: string | null;
}

/**
 * Insert a new audit record. The `ts` is filled in by the DB default
 * (datetime('now')) so all rows in the same transaction get the same
 * wall-clock time the action actually happened.
 */
export function recordAudit(input: RecordAuditInput): AuditRecord {
  const db = getDatabase();
  const stmt = db.prepare(
    `INSERT INTO audit_log (guild_id, actor_id, actor_tag, action, target, details)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const res = stmt.run(
    input.guildId,
    input.actorId,
    input.actorTag,
    input.action,
    input.target ?? null,
    input.details ?? null,
  );
  const row = db
    .prepare('SELECT * FROM audit_log WHERE id = ?')
    .get(res.lastInsertRowid) as any;
  return mapRow(row);
}

export interface ListAuditOpts {
  /** 1-indexed page number. Defaults to 1. */
  page?: number;
  /** Page size. Defaults to 20. Clamped to [1, 50]. */
  pageSize?: number;
  /** Filter by Discord user snowflake. */
  actorId?: string;
  /** Filter by action prefix (e.g. 'server.add' matches 'server.add', 'server.add.alias'). */
  actionPrefix?: string;
  /** Filter by exact action name. */
  action?: string;
  /** ISO timestamp lower bound (inclusive). */
  since?: string;
  /** ISO timestamp upper bound (inclusive). */
  until?: string;
}

export interface ListAuditResult {
  rows: AuditRecord[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

/**
 * Paginated query over the audit log. Filters compose with AND.
 * Default ordering is newest first.
 */
export function listAudit(guildId: string, opts: ListAuditOpts = {}): ListAuditResult {
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const pageSize = Math.min(50, Math.max(1, Math.floor(opts.pageSize ?? 20)));
  const offset = (page - 1) * pageSize;

  const where: string[] = ['guild_id = ?'];
  const params: any[] = [guildId];
  if (opts.actorId) {
    where.push('actor_id = ?');
    params.push(opts.actorId);
  }
  if (opts.action) {
    where.push('action = ?');
    params.push(opts.action);
  } else if (opts.actionPrefix) {
    where.push('action LIKE ?');
    params.push(`${opts.actionPrefix}%`);
  }
  if (opts.since) {
    where.push('ts >= ?');
    params.push(opts.since);
  }
  if (opts.until) {
    where.push('ts <= ?');
    params.push(opts.until);
  }
  const whereSql = where.join(' AND ');

  const db = getDatabase();
  const total = (
    db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE ${whereSql}`).get(...params) as any
  ).n as number;

  const rows = db
    .prepare(
      `SELECT * FROM audit_log WHERE ${whereSql}
       ORDER BY ts DESC, id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, pageSize, offset) as any[];

  return {
    rows: rows.map(mapRow),
    total,
    page,
    pageSize,
    hasMore: offset + rows.length < total,
  };
}

/**
 * Delete audit records older than the given number of days. Returns the
 * number of rows actually removed. Intended for a future cron / `/admin`
 * maintenance command — not wired yet, exposed for tests.
 */
export function pruneAudit(guildId: string, olderThanDays: number): number {
  const db = getDatabase();
  const res = db
    .prepare(
      `DELETE FROM audit_log
       WHERE guild_id = ?
         AND ts < datetime('now', ?)`,
    )
    .run(guildId, `-${Math.max(1, Math.floor(olderThanDays))} days`);
  return res.changes;
}

/**
 * Return the set of distinct actions stored for a guild. Useful for the
 * `/admin audit` UI to suggest valid filters.
 */
export function listAuditActions(guildId: string): string[] {
  const rows = getDatabase()
    .prepare(
      `SELECT DISTINCT action FROM audit_log WHERE guild_id = ? ORDER BY action`,
    )
    .all(guildId) as Array<{ action: string }>;
  return rows.map((r) => r.action);
}

function mapRow(r: any): AuditRecord {
  return {
    id: r.id,
    guildId: r.guild_id,
    actorId: r.actor_id,
    actorTag: r.actor_tag,
    action: r.action,
    target: r.target,
    details: r.details,
    ts: r.ts,
  };
}

/**
 * Repository for the `scheduled_commands` table.
 *
 * A scheduled_command is a recurring RCON command the bot dispatches
 * on a fixed interval (in minutes). Mirrors the shape of the
 * `broadcasts` repo, but the payload is a raw command (e.g. `say …`,
 * `global.say …`, `server.save`, `entity.spawn boat`) instead of a
 * pre-prefixed `say` text.
 *
 * Schema (see `db/migrations.ts`):
 *   id            INTEGER PK
 *   guild_id      TEXT    not null
 *   server_id     TEXT    not null
 *   command_text  TEXT    not null  — raw RCON command, no prefix
 *   interval_min  INTEGER not null (positive)
 *   enabled       INTEGER not null (0 / 1)
 *   created_by    TEXT    not null
 *   created_at    TEXT    default datetime('now')
 *   updated_at    TEXT    default datetime('now')
 *   last_sent_at  INTEGER  — ms epoch, null until first send
 */
import { getDatabase } from '../connection.js';

export type ScheduledCommandRow = {
  id: number;
  guildId: string;
  serverId: string;
  commandText: string;
  intervalMin: number;
  enabled: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastSentAt: number | null;
};

export type ScheduledCommandInput = {
  guildId: string;
  serverId: string;
  commandText: string;
  intervalMin: number;
  createdBy: string;
};

export type ScheduledCommandPatch = Partial<{
  commandText: string;
  intervalMin: number;
  enabled: boolean;
}>;

function rowToScheduledCommand(row: unknown): ScheduledCommandRow {
  const r = row as Record<string, unknown>;
  return {
    id: r.id as number,
    guildId: r.guild_id as string,
    serverId: r.server_id as string,
    commandText: r.command_text as string,
    intervalMin: r.interval_min as number,
    enabled: (r.enabled as number) === 1,
    createdBy: r.created_by as string,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    lastSentAt: (r.last_sent_at as number | null) ?? null,
  };
}

/** Insert a new scheduled command. Returns the row id. */
export function insertScheduledCommand(input: ScheduledCommandInput): number {
  const db = getDatabase();
  const info = db
    .prepare(
      `INSERT INTO scheduled_commands
         (guild_id, server_id, command_text, interval_min, enabled,
          created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, datetime('now'), datetime('now'))`,
    )
    .run(
      input.guildId,
      input.serverId,
      input.commandText,
      input.intervalMin,
      input.createdBy,
    );
  return info.lastInsertRowid as number;
}

/** Look up a single scheduled command by id. Returns null if missing. */
export function getScheduledCommandById(id: number): ScheduledCommandRow | null {
  const db = getDatabase();
  const row = db
    .prepare('SELECT * FROM scheduled_commands WHERE id = ?')
    .get(id);
  return row ? rowToScheduledCommand(row) : null;
}

/** Every scheduled command for a guild — used by /timer list. */
export function listScheduledCommands(guildId: string): ScheduledCommandRow[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM scheduled_commands
       WHERE guild_id = ?
       ORDER BY server_id, id`,
    )
    .all(guildId);
  return rows.map(rowToScheduledCommand);
}

/** Scheduled commands scoped to a single server. */
export function listScheduledCommandsByServer(
  guildId: string,
  serverId: string,
): ScheduledCommandRow[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM scheduled_commands
       WHERE guild_id = ? AND server_id = ?
       ORDER BY id`,
    )
    .all(guildId, serverId);
  return rows.map(rowToScheduledCommand);
}

/**
 * Hot-path read for the scheduler tick (typically every 30s).
 * Index `idx_scheduled_commands_active` keeps this cheap even at
 * scale. We read every field the scheduler needs; the row size is
 * the same as broadcasts.
 */
export function getActiveScheduledCommands(): ScheduledCommandRow[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM scheduled_commands WHERE enabled = 1 ORDER BY id`,
    )
    .all();
  return rows.map(rowToScheduledCommand);
}

/**
 * Patch the editable fields. Only fields present in `patch` are
 * written. Returns the new row, or null if the id doesn't exist.
 */
export function patchScheduledCommand(
  id: number,
  patch: ScheduledCommandPatch,
): ScheduledCommandRow | null {
  const db = getDatabase();
  const current = getScheduledCommandById(id);
  if (!current) return null;
  const commandText = patch.commandText ?? current.commandText;
  const intervalMin = patch.intervalMin ?? current.intervalMin;
  const enabled =
    patch.enabled === undefined ? current.enabled : patch.enabled;
  db.prepare(
    `UPDATE scheduled_commands
     SET command_text = ?, interval_min = ?, enabled = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(commandText, intervalMin, enabled ? 1 : 0, id);
  return getScheduledCommandById(id);
}

/** Remove a scheduled command. Returns true if a row was deleted. */
export function deleteScheduledCommand(id: number): boolean {
  const db = getDatabase();
  const r = db
    .prepare('DELETE FROM scheduled_commands WHERE id = ?')
    .run(id);
  return r.changes > 0;
}

/**
 * Called by the scheduler immediately after a successful enqueue.
 * Stores `now` (ms epoch) so the next tick can do a cheap
 * `now - last_sent_at >= interval_min * 60_000` check without
 * parsing iso8601 strings.
 *
 * Returns the new lastSentAt value, or null if the row is gone
 * (e.g. it was deleted between the tick and the enqueue).
 */
export function markScheduledCommandSent(id: number): number | null {
  const db = getDatabase();
  const now = Date.now();
  const r = db
    .prepare(
      `UPDATE scheduled_commands
       SET last_sent_at = ?, updated_at = datetime('now')
       WHERE id = ?`,
    )
    .run(now, id);
  return r.changes > 0 ? now : null;
}

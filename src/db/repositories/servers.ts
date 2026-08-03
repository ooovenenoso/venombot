import { getDatabase } from '../connection.js';
import { activatePersistedVenomServerSlot, type VenomServerSlot } from './venom-saas.js';
import type { VenomSecretBox } from '../../saas/crypto.js';
import { deleteEncryptedRconPasswords, ENCRYPTED_PASSWORD_MARKER, storeEncryptedRconPassword } from '../../saas/secret-store.js';

export type ServerRow = {
  id: string;
  guildId: string;
  label: string;
  host: string;
  port: number;
  password: string; // always "redacted" in rowFromDb()
  createdAt: string;
  updatedAt: string;
};

export type ServerInput = {
  id: string;
  label: string;
  host: string;
  port: number;
  password: string;
};

function rowFromDb(r: any): ServerRow {
  return {
    id: r.id,
    guildId: r.guild_id,
    label: r.label,
    host: r.host,
    port: r.port,
    password: 'redacted',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function upsertServer(guildId: string, s: ServerInput): ServerRow {
  const db = getDatabase();
  db.prepare(
    `
    INSERT INTO servers (id, guild_id, label, host, port, password)
    VALUES (@id, @guildId, @label, @host, @port, @password)
    ON CONFLICT(id, guild_id) DO UPDATE SET
      label=excluded.label, host=excluded.host, port=excluded.port,
      password=excluded.password, updated_at=datetime('now')
  `,
  ).run({ ...s, guildId });
  return rowFromDb(
    db.prepare('SELECT * FROM servers WHERE id=? AND guild_id=?').get(s.id, guildId),
  );
}

export class VenomSlotUnavailableError extends Error {
  constructor() {
    super('No paid VenomBot gameserver slot remains available.');
    this.name = 'VenomSlotUnavailableError';
  }
}

/** Persist a server and consume its slot in the same SQLite transaction. */
export function upsertServerWithVenomSlot(
  guildId: string,
  server: ServerInput,
  requireSlot: boolean,
): { server: ServerRow; slot: VenomServerSlot | null } {
  const db = getDatabase();
  return db.transaction(() => {
    const saved = upsertServer(guildId, server);
    const slot = activatePersistedVenomServerSlot(guildId, server.id);
    if (requireSlot && !slot) throw new VenomSlotUnavailableError();
    return { server: saved, slot };
  })();
}

export function upsertEncryptedServerWithVenomSlot(
  guildId: string,
  server: ServerInput,
  requireSlot: boolean,
  box: VenomSecretBox,
): { server: ServerRow; slot: VenomServerSlot | null } {
  const db = getDatabase();
  return db.transaction(() => {
    const saved = upsertServer(guildId, { ...server, password: ENCRYPTED_PASSWORD_MARKER });
    storeEncryptedRconPassword(guildId, server.id, server.password, box);
    const slot = activatePersistedVenomServerSlot(guildId, server.id);
    if (requireSlot && !slot) throw new VenomSlotUnavailableError();
    return { server: saved, slot };
  })();
}

export function listServers(guildId: string): ServerRow[] {
  return (
    getDatabase()
      .prepare('SELECT * FROM servers WHERE guild_id=? ORDER BY label')
      .all(guildId) as any[]
  ).map(rowFromDb);
}

export function getServer(guildId: string, id: string): ServerRow | null {
  const r = getDatabase()
    .prepare('SELECT * FROM servers WHERE id=? AND guild_id=?')
    .get(id, guildId) as any;
  return r ? rowFromDb(r) : null;
}

export function deleteServer(guildId: string, id: string): boolean {
  const db = getDatabase();
  return db.transaction(() => {
    deleteEncryptedRconPasswords(guildId, id);
    db.prepare(
      "UPDATE venom_endpoint_claims SET status='released',updated_at=datetime('now') WHERE guild_id=? AND server_id=? AND status='active'",
    ).run(guildId, id);
    return db.prepare('DELETE FROM servers WHERE id=? AND guild_id=?').run(id, guildId).changes > 0;
  })();
}

export function serverHasEncryptedRconPassword(guildId: string, id: string): boolean {
  const row = getDatabase().prepare('SELECT password FROM servers WHERE id=? AND guild_id=?').get(id, guildId) as { password: string } | undefined;
  return row?.password === ENCRYPTED_PASSWORD_MARKER;
}

/** Returns true if the server has been muted (RCE events suppressed at receiver). */
export function isServerMuted(guildId: string, id: string): boolean {
  const r = getDatabase()
    .prepare('SELECT muted FROM servers WHERE id=? AND guild_id=?')
    .get(id, guildId) as { muted: number } | undefined;
  return r?.muted === 1;
}

/**
 * Flip the muted flag on a server. Returns the new state, or null if the
 * server doesn't exist. Idempotent — setting muted on an already-muted
 * server is a no-op (still returns the resulting state).
 */
export function setServerMuted(
  guildId: string,
  id: string,
  muted: boolean,
): boolean | null {
  const db = getDatabase();
  const exists = db
    .prepare('SELECT 1 FROM servers WHERE id=? AND guild_id=?')
    .get(id, guildId);
  if (!exists) return null;
  db.prepare(
    `UPDATE servers SET muted = ?, updated_at = datetime('now')
     WHERE id = ? AND guild_id = ?`,
  ).run(muted ? 1 : 0, id, guildId);
  return muted;
}

/**
 * Snapshot returned by getServerLastStatus. `at` is ms epoch (or null if
 * the server has never reported status). `info` is the parsed JSON from
 * the last ServerInfoUpdated event (shape varies by RCE version; we keep
 * it as a flexible record).
 */
export interface ServerLastStatus {
  /** Epoch ms when the snapshot was recorded; null if never. */
  at: number | null;
  /** Parsed ServerInfo payload (Players, MaxPlayers, Map, Framerate, ...). */
  info: Record<string, unknown> | null;
}

/**
 * Persist the most recent server-info snapshot. Called by the rce-event
 * bridge on every ServerInfoUpdated / PlayerListUpdated event.
 *
 * Returns true if the row was updated, false if the server row doesn't
 * exist (shouldn't happen in practice since the server was added before
 * RCE could connect, but we guard anyway).
 *
 * `updated_at` is NOT touched here — last_status_at is the timestamp of
 * the RCE event, not a write timestamp. Mixing them would muddle audit.
 */
export function setServerLastStatus(
  guildId: string,
  id: string,
  info: Record<string, unknown>,
  atMs: number,
): boolean {
  const db = getDatabase();
  const result = db
    .prepare(
      `UPDATE servers SET last_status_json = ?, last_status_at = ?
       WHERE id = ? AND guild_id = ?`,
    )
    .run(JSON.stringify(info), atMs, id, guildId);
  return result.changes > 0;
}

/**
 * Read the last-known status snapshot. Returns { at: null, info: null }
 * if the server has never reported anything. Safe to call on any server
 * row; the columns are nullable.
 */
export function getServerLastStatus(
  guildId: string,
  id: string,
): ServerLastStatus {
  const r = getDatabase()
    .prepare(
      'SELECT last_status_json, last_status_at FROM servers WHERE id=? AND guild_id=?',
    )
    .get(id, guildId) as
    | { last_status_json: string | null; last_status_at: number | null }
    | undefined;
  if (!r || r.last_status_json == null || r.last_status_at == null) {
    return { at: null, info: null };
  }
  try {
    const info = JSON.parse(r.last_status_json) as Record<string, unknown>;
    return { at: r.last_status_at, info };
  } catch {
    // Corrupted JSON shouldn't crash /admin status — return null and let
    // the caller decide what to display.
    return { at: r.last_status_at, info: null };
  }
}

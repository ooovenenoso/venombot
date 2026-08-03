import { getDatabase } from '../connection.js';

export type VenomOnboardingState =
  | 'created' | 'guild_selected' | 'server_verified' | 'checkout_pending'
  | 'paid' | 'provisioning' | 'completed' | 'expired' | 'cancelled' | 'failed';

export type VenomOnboardingSession = {
  id: string;
  guildId: string;
  discordUserId: string;
  state: VenomOnboardingState;
  selectedPriceId: string | null;
  requestedQuantity: number;
  serverId: string | null;
  endpointFingerprint: string | null;
  verifiedHost: string | null;
  verifiedPort: number | null;
  serverIdentity: Record<string, unknown> | null;
  stripeCheckoutSessionId: string | null;
  failureCode: string | null;
  tokenVersion: number;
  signedTokenHash: string;
  encryptedPayload: string | null;
  expiresAt: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

function parseJson(value: unknown): Record<string, unknown> | null {
  if (!value) return null;
  try { return JSON.parse(String(value)); } catch { return null; }
}

function sessionRow(row: any): VenomOnboardingSession {
  return {
    id: String(row.id), guildId: String(row.guild_id), discordUserId: String(row.discord_user_id),
    state: String(row.state) as VenomOnboardingState,
    selectedPriceId: row.selected_price_id == null ? null : String(row.selected_price_id),
    requestedQuantity: Number(row.requested_quantity), serverId: row.server_id == null ? null : String(row.server_id),
    endpointFingerprint: row.endpoint_fingerprint == null ? null : String(row.endpoint_fingerprint),
    verifiedHost: row.verified_host == null ? null : String(row.verified_host),
    verifiedPort: row.verified_port == null ? null : Number(row.verified_port),
    serverIdentity: parseJson(row.server_identity_json),
    stripeCheckoutSessionId: row.stripe_checkout_session_id == null ? null : String(row.stripe_checkout_session_id),
    failureCode: row.failure_code == null ? null : String(row.failure_code), tokenVersion: Number(row.token_version ?? 1),
    signedTokenHash: String(row.signed_token_hash), encryptedPayload: row.encrypted_payload == null ? null : String(row.encrypted_payload),
    expiresAt: String(row.expires_at), completedAt: row.completed_at == null ? null : String(row.completed_at),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at),
  };
}

export function createVenomOnboardingSession(input: {
  id: string; guildId: string; discordUserId: string; requestedQuantity: number;
  selectedPriceId?: string | null; signedTokenHash: string; expiresAt: string;
}): VenomOnboardingSession {
  const db = getDatabase();
  db.prepare(
    `INSERT INTO venom_onboarding_sessions(
       id,guild_id,discord_user_id,state,selected_price_id,requested_quantity,signed_token_hash,expires_at
     ) VALUES(?,?,?,'guild_selected',?,?,?,?)`,
  ).run(
    input.id, input.guildId, input.discordUserId, input.selectedPriceId ?? null,
    input.requestedQuantity, input.signedTokenHash, input.expiresAt,
  );
  return getVenomOnboardingSession(input.id)!;
}

export function getVenomOnboardingSession(id: string): VenomOnboardingSession | null {
  const row = getDatabase().prepare('SELECT * FROM venom_onboarding_sessions WHERE id=?').get(id);
  return row ? sessionRow(row) : null;
}

export function getActiveVenomOnboardingSession(guildId: string, discordUserId?: string): VenomOnboardingSession | null {
  const params: unknown[] = [guildId];
  let userClause = '';
  if (discordUserId) { userClause = 'AND discord_user_id=?'; params.push(discordUserId); }
  const row = getDatabase().prepare(
    `SELECT * FROM venom_onboarding_sessions
     WHERE guild_id=? ${userClause}
       AND state NOT IN ('completed','expired','cancelled','failed')
       AND julianday(expires_at) > julianday('now')
     ORDER BY created_at DESC LIMIT 1`,
  ).get(...params);
  return row ? sessionRow(row) : null;
}

export function listRecoverableVenomOnboardingSessions(limit = 100): VenomOnboardingSession[] {
  return (getDatabase().prepare(
    `SELECT * FROM venom_onboarding_sessions
     WHERE (state IN ('paid','provisioning')
        OR (state='checkout_pending' AND julianday(expires_at) > julianday('now')))
     ORDER BY updated_at LIMIT ?`,
  ).all(Math.max(1, Math.min(500, limit))) as any[]).map(sessionRow);
}

const PATCH_COLUMNS: Record<string, string> = {
  state: 'state', selectedPriceId: 'selected_price_id', requestedQuantity: 'requested_quantity',
  serverId: 'server_id', endpointFingerprint: 'endpoint_fingerprint', verifiedHost: 'verified_host',
  verifiedPort: 'verified_port', serverIdentity: 'server_identity_json', stripeCheckoutSessionId: 'stripe_checkout_session_id',
  failureCode: 'failure_code', signedTokenHash: 'signed_token_hash', encryptedPayload: 'encrypted_payload',
  expiresAt: 'expires_at', completedAt: 'completed_at',
};

export function updateVenomOnboardingSession(
  id: string,
  patch: Partial<Omit<VenomOnboardingSession, 'id' | 'guildId' | 'discordUserId' | 'createdAt' | 'updatedAt' | 'tokenVersion'>>,
  expectedStates?: VenomOnboardingState[],
): VenomOnboardingSession {
  const entries = Object.entries(patch).filter(([key, value]) => value !== undefined && PATCH_COLUMNS[key]);
  if (!entries.length) return getVenomOnboardingSession(id)!;
  const sets = entries.map(([key]) => `${PATCH_COLUMNS[key]}=?`);
  const values = entries.map(([key, value]) => key === 'serverIdentity' && value != null ? JSON.stringify(value) : value);
  let where = 'id=?'; values.push(id);
  if (expectedStates?.length) {
    where += ` AND state IN (${expectedStates.map(() => '?').join(',')})`;
    values.push(...expectedStates);
  }
  const result = getDatabase().prepare(
    `UPDATE venom_onboarding_sessions SET ${sets.join(',')},updated_at=datetime('now') WHERE ${where}`,
  ).run(...values);
  if (result.changes !== 1) throw new Error('Onboarding session state changed or no longer exists.');
  return getVenomOnboardingSession(id)!;
}

export function expireVenomOnboardingSessions(): number {
  const db = getDatabase();
  return db.transaction(() => {
    const expired = db.prepare(
      `SELECT id FROM venom_onboarding_sessions
       WHERE state IN ('created','guild_selected','server_verified','checkout_pending')
         AND julianday(expires_at) <= julianday('now')`,
    ).all() as Array<{ id: string }>;
    for (const row of expired) {
      db.prepare("UPDATE venom_onboarding_sessions SET state='expired',failure_code='expired',updated_at=datetime('now') WHERE id=?").run(row.id);
      db.prepare("UPDATE venom_endpoint_claims SET status='released',updated_at=datetime('now') WHERE onboarding_session_id=? AND status='provisional'").run(row.id);
    }
    return expired.length;
  })();
}

export class VenomEndpointClaimConflictError extends Error {
  constructor(public readonly ownerGuildId: string) {
    super('This RCON endpoint is already claimed by another VenomBot tenant or onboarding session.');
    this.name = 'VenomEndpointClaimConflictError';
  }
}

export function claimVenomEndpoint(input: {
  fingerprint: string; guildId: string; onboardingSessionId: string; normalizedHost: string;
  port: number; verifiedBy: string; identity: Record<string, unknown>; expiresAt: string;
}): void {
  const db = getDatabase();
  db.transaction(() => {
    db.prepare(
      `UPDATE venom_endpoint_claims SET status='released',updated_at=datetime('now')
       WHERE status='provisional' AND expires_at IS NOT NULL AND julianday(expires_at) <= julianday('now')`,
    ).run();
    const existing = db.prepare(
      `SELECT guild_id,onboarding_session_id,status FROM venom_endpoint_claims WHERE host_fingerprint=?`,
    ).get(input.fingerprint) as { guild_id: string; onboarding_session_id: string; status: string } | undefined;
    if (existing && existing.status !== 'released' && existing.onboarding_session_id !== input.onboardingSessionId) {
      throw new VenomEndpointClaimConflictError(existing.guild_id);
    }
    db.prepare("UPDATE venom_endpoint_claims SET status='released',updated_at=datetime('now') WHERE onboarding_session_id=? AND host_fingerprint<>?")
      .run(input.onboardingSessionId, input.fingerprint);
    db.prepare(
      `INSERT INTO venom_endpoint_claims(
         host_fingerprint,guild_id,onboarding_session_id,normalized_host,port,status,verified_by,identity_json,expires_at
       ) VALUES(?,?,?,?,?,'provisional',?,?,?)
       ON CONFLICT(host_fingerprint) DO UPDATE SET
         guild_id=excluded.guild_id,onboarding_session_id=excluded.onboarding_session_id,
         normalized_host=excluded.normalized_host,port=excluded.port,status='provisional',verified_by=excluded.verified_by,
         identity_json=excluded.identity_json,expires_at=excluded.expires_at,updated_at=datetime('now')`,
    ).run(
      input.fingerprint, input.guildId, input.onboardingSessionId, input.normalizedHost, input.port,
      input.verifiedBy, JSON.stringify(input.identity), input.expiresAt,
    );
  })();
}

export function extendVenomEndpointClaim(sessionId: string, expiresAt: string | null): void {
  const result = getDatabase().prepare(
    `UPDATE venom_endpoint_claims SET expires_at=?,updated_at=datetime('now')
     WHERE onboarding_session_id=? AND status='provisional'`,
  ).run(expiresAt, sessionId);
  if (result.changes !== 1) throw new Error('Verified RCON endpoint claim is missing or no longer provisional.');
}

export function activateVenomEndpointClaim(sessionId: string, serverId: string): void {
  const result = getDatabase().prepare(
    `UPDATE venom_endpoint_claims SET status='active',server_id=?,expires_at=NULL,updated_at=datetime('now')
     WHERE onboarding_session_id=? AND (status='provisional' OR (status='active' AND server_id=?))`,
  ).run(serverId, sessionId, serverId);
  if (result.changes !== 1) throw new Error('Verified RCON endpoint claim is missing or no longer provisional.');
}

export function releaseVenomEndpointClaim(sessionId: string): void {
  getDatabase().prepare(
    "UPDATE venom_endpoint_claims SET status='released',updated_at=datetime('now') WHERE onboarding_session_id=? AND status='provisional'",
  ).run(sessionId);
}

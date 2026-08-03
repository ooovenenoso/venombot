import { getDatabase } from '../connection.js';

export type ConnectOnboardingState = 'pending' | 'restricted' | 'complete' | 'disabled';

export type ConnectAccountRow = {
  guildId: string;
  stripeAccountId: string;
  onboardingState: ConnectOnboardingState;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  requirementsDisabledReason: string | null;
  defaultCurrency: string;
  country: string | null;
  email: string | null;
  payoutsScheduleInterval: string | null;
  applicationFeeBps: number;
  createdAt: string;
  updatedAt: string;
  lastSyncedAt: string | null;
  disconnectedAt: string | null;
  disconnectedReason: string | null;
};

function rowFrom(raw: any): ConnectAccountRow {
  return {
    guildId: raw.guild_id,
    stripeAccountId: raw.stripe_account_id,
    onboardingState: raw.onboarding_state,
    chargesEnabled: raw.charges_enabled === 1,
    payoutsEnabled: raw.payouts_enabled === 1,
    detailsSubmitted: raw.details_submitted === 1,
    requirementsDisabledReason: raw.requirements_disabled_reason ?? null,
    defaultCurrency: raw.default_currency ?? 'usd',
    country: raw.country ?? null,
    email: raw.email ?? null,
    payoutsScheduleInterval: raw.payouts_schedule_interval ?? null,
    applicationFeeBps: raw.application_fee_bps ?? 1000,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    lastSyncedAt: raw.last_synced_at ?? null,
    disconnectedAt: raw.disconnected_at ?? null,
    disconnectedReason: raw.disconnected_reason ?? null,
  };
}

export function getConnectAccount(guildId: string): ConnectAccountRow | null {
  const row = getDatabase()
    .prepare(`SELECT * FROM venom_connect_accounts WHERE guild_id = ?`)
    .get(guildId);
  return row ? rowFrom(row) : null;
}

export function findConnectAccountByStripeId(stripeAccountId: string): ConnectAccountRow | null {
  const row = getDatabase()
    .prepare(`SELECT * FROM venom_connect_accounts WHERE stripe_account_id = ?`)
    .get(stripeAccountId);
  return row ? rowFrom(row) : null;
}

export function upsertConnectAccount(input: Partial<ConnectAccountRow> & {
  guildId: string;
  stripeAccountId: string;
}): void {
  getDatabase().prepare(`
    INSERT INTO venom_connect_accounts (
      guild_id, stripe_account_id, onboarding_state, charges_enabled, payouts_enabled,
      details_submitted, requirements_disabled_reason, default_currency, country, email,
      payouts_schedule_interval, application_fee_bps, last_synced_at
    ) VALUES (
      @guild_id, @stripe_account_id, @onboarding_state, @charges, @payouts,
      @details, @disabled_reason, @currency, @country, @email,
      @payouts_schedule, @application_fee_bps, @last_synced_at
    )
    ON CONFLICT(guild_id) DO UPDATE SET
      stripe_account_id=excluded.stripe_account_id,
      onboarding_state=CASE WHEN venom_connect_accounts.disconnected_at IS NOT NULL THEN 'disabled' ELSE excluded.onboarding_state END,
      charges_enabled=CASE WHEN venom_connect_accounts.disconnected_at IS NOT NULL THEN 0 ELSE excluded.charges_enabled END,
      payouts_enabled=CASE WHEN venom_connect_accounts.disconnected_at IS NOT NULL THEN 0 ELSE excluded.payouts_enabled END,
      details_submitted=excluded.details_submitted,
      requirements_disabled_reason=excluded.requirements_disabled_reason,
      default_currency=excluded.default_currency,
      country=excluded.country,
      email=excluded.email,
      payouts_schedule_interval=excluded.payouts_schedule_interval,
      application_fee_bps=excluded.application_fee_bps,
      last_synced_at=excluded.last_synced_at,
      updated_at=datetime('now')
  `).run({
    guild_id: input.guildId,
    stripe_account_id: input.stripeAccountId,
    onboarding_state: input.onboardingState ?? 'pending',
    charges: input.chargesEnabled === true ? 1 : 0,
    payouts: input.payoutsEnabled === true ? 1 : 0,
    details: input.detailsSubmitted === true ? 1 : 0,
    disabled_reason: input.requirementsDisabledReason ?? null,
    currency: input.defaultCurrency ?? 'usd',
    country: input.country ?? null,
    email: input.email ?? null,
    payouts_schedule: input.payoutsScheduleInterval ?? null,
    application_fee_bps: input.applicationFeeBps ?? 1000,
    last_synced_at: input.lastSyncedAt ?? new Date().toISOString(),
  });
}

export function disconnectConnectAccount(guildId: string, reason: string): void {
  const db = getDatabase();
  const pending = db.prepare(`
    SELECT COUNT(*) AS count
      FROM agentsupport_proposals
     WHERE guild_id = ?
       AND status = 'pending_payment'
       AND stripe_account_label IS NOT NULL
  `).get(guildId) as { count: number };
  if (pending.count > 0) {
    throw new Error(`cannot_disconnect_with_${pending.count}_pending_connect_proposals`);
  }
  const result = db.prepare(`
    UPDATE venom_connect_accounts
       SET disconnected_at = datetime('now'),
           disconnected_reason = ?,
           onboarding_state = 'disabled',
           charges_enabled = 0,
           payouts_enabled = 0,
           updated_at = datetime('now')
     WHERE guild_id = ?
  `).run(reason.slice(0, 200), guildId);
  if (result.changes !== 1) throw new Error('connect_account_not_found');
}

export function reconnectConnectAccount(guildId: string): void {
  const result = getDatabase().prepare(`
    UPDATE venom_connect_accounts
       SET disconnected_at=NULL,
           disconnected_reason=NULL,
           onboarding_state='pending',
           charges_enabled=0,
           payouts_enabled=0,
           updated_at=datetime('now')
     WHERE guild_id=? AND disconnected_at IS NOT NULL
  `).run(guildId);
  if (result.changes !== 1) throw new Error('connect_account_not_disconnected');
}

export function claimConnectDashboardCapability(guildId: string, nonce: string, expiresAt: number): boolean {
  const db = getDatabase();
  const claim = db.transaction(() => {
    db.prepare(`DELETE FROM venom_connect_dashboard_capabilities WHERE expires_at < ?`).run(Math.floor(Date.now() / 1000));
    const tenantExists = db.prepare(`SELECT 1 FROM tenants WHERE guild_id = ?`).pluck().get(guildId) === 1;
    if (!tenantExists) return false;
    return db.prepare(`
      INSERT OR IGNORE INTO venom_connect_dashboard_capabilities (nonce, guild_id, expires_at)
      VALUES (?, ?, ?)
    `).run(nonce, guildId, expiresAt).changes === 1;
  });
  return claim();
}

export type OnboardingLinkRow = {
  id: number;
  guildId: string;
  stripeAccountId: string;
  url: string;
  expiresAt: string;
  createdAt: string;
  consumedAt: string | null;
};

export function saveOnboardingLink(input: Omit<OnboardingLinkRow, 'id' | 'createdAt' | 'consumedAt'>): OnboardingLinkRow {
  const db = getDatabase();
  db.prepare(`UPDATE venom_connect_onboarding_links SET consumed_at = datetime('now') WHERE guild_id = ? AND consumed_at IS NULL`).run(input.guildId);
  const result = db.prepare(`
    INSERT INTO venom_connect_onboarding_links (guild_id, stripe_account_id, url, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(input.guildId, input.stripeAccountId, '', input.expiresAt);
  const row: any = db.prepare(`SELECT * FROM venom_connect_onboarding_links WHERE id = ?`).get(result.lastInsertRowid);
  return {
    id: Number(row.id),
    guildId: row.guild_id,
    stripeAccountId: row.stripe_account_id,
    url: row.url,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    consumedAt: row.consumed_at,
  };
}

export function latestActiveOnboardingLink(guildId: string): OnboardingLinkRow | null {
  const row: any = getDatabase().prepare(`
    SELECT * FROM venom_connect_onboarding_links
     WHERE guild_id = ?
       AND consumed_at IS NULL
       AND datetime(expires_at) > datetime('now')
     ORDER BY id DESC LIMIT 1
  `).get(guildId);
  if (!row) return null;
  return {
    id: Number(row.id),
    guildId: row.guild_id,
    stripeAccountId: row.stripe_account_id,
    url: row.url,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    consumedAt: row.consumed_at,
  };
}

export function markOnboardingLinkConsumed(id: number): void {
  getDatabase().prepare(`UPDATE venom_connect_onboarding_links SET consumed_at = datetime('now') WHERE id = ?`).run(id);
}

export type ConnectEventRow = {
  eventId: string;
  stripeAccountId: string | null;
  eventType: string;
  livemode: boolean;
  payloadHash: string;
  payloadJson: string;
  receivedAt: string;
  processedAt: string | null;
  processingError: string | null;
  nextRetryAt: string | null;
  attemptCount: number;
};

export function recordConnectEvent(input: {
  eventId: string;
  stripeAccountId: string | null;
  eventType: string;
  livemode: boolean;
  payloadHash: string;
  payloadJson: string;
}): { inserted: boolean; inFlight: boolean } {
  const db = getDatabase();
  if (!input.eventId) return { inserted: false, inFlight: false };
  const inserted = db.prepare(`
    INSERT OR IGNORE INTO venom_connect_events
      (event_id, stripe_account_id, event_type, livemode, payload_hash, payload_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    input.eventId,
    input.stripeAccountId,
    input.eventType,
    input.livemode ? 1 : 0,
    input.payloadHash,
    '{}',
  );
  if (inserted.changes === 1) return { inserted: true, inFlight: false };

  // A failed or abandoned delivery must be claimable by Stripe's retry.
  const reclaimed = db.prepare(`
    UPDATE venom_connect_events
       SET processing_error = NULL,
           processed_at = NULL,
           next_retry_at = NULL,
           received_at = datetime('now')
     WHERE event_id = ?
       AND (
         processing_error IS NOT NULL
         OR (processed_at IS NULL AND received_at <= datetime('now', '-5 minutes'))
       )
  `).run(input.eventId);
  if (reclaimed.changes === 1) return { inserted: true, inFlight: false };

  const state = db.prepare(`SELECT processed_at AS processedAt, processing_error AS processingError FROM venom_connect_events WHERE event_id=?`).get(input.eventId) as { processedAt: string | null; processingError: string | null } | undefined;
  return { inserted: false, inFlight: Boolean(state && state.processedAt === null && state.processingError === null) };
}

export function markConnectEventProcessed(eventId: string, error: string | null = null): void {
  const db = getDatabase();
  db.prepare(`
    UPDATE venom_connect_events
       SET processed_at = datetime('now'),
           processing_error = ?,
           attempt_count = attempt_count + 1,
           next_retry_at = CASE WHEN ? IS NULL THEN NULL ELSE datetime('now', '+60 seconds') END
     WHERE event_id = ?
  `).run(error, error, eventId);
}

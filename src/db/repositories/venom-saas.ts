import { getDatabase } from '../connection.js';

export const VENOM_MEMBERSHIP_STATUSES = [
  'pending',
  'trialing',
  'active',
  'past_due',
  'grace',
  'suspended',
  'cancelled',
  'internal',
  'banned',
] as const;

export type VenomMembershipStatus = (typeof VENOM_MEMBERSHIP_STATUSES)[number];

export const VENOM_SLOT_STATUSES = [
  'pending_verification',
  'pending_payment',
  'active',
  'disabled',
  'scheduled_for_removal',
  'suspended',
  'cancelled',
] as const;

export type VenomSlotStatus = (typeof VENOM_SLOT_STATUSES)[number];

export type VenomSubscription = {
  guildId: string;
  membershipStatus: VenomMembershipStatus;
  billingRequired: boolean;
  unlimitedSlots: boolean;
  paidQuantity: number;
  desiredQuantity: number | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  stripeSubscriptionItemId: string | null;
  stripePriceId: string | null;
  stripeStatus: string | null;
  stripeCheckoutSessionId: string | null;
  stripeCheckoutUrl: string | null;
  customerEmail: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  graceEndsAt: string | null;
  pendingQuantityEffectiveAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  platformOverrideStatus: 'suspended' | 'banned' | null;
  platformOverrideReason: string | null;
  platformOverrideBy: string | null;
  platformOverrideAt: string | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type VenomServerSlot = {
  guildId: string;
  serverId: string;
  status: VenomSlotStatus;
  activatedAt: string | null;
  deactivatedAt: string | null;
  billingPeriodEnd: string | null;
  createdAt: string;
  updatedAt: string;
};

const subscriptionRow = (r: any): VenomSubscription => ({
  guildId: String(r.guild_id),
  membershipStatus: r.membership_status as VenomMembershipStatus,
  billingRequired: Number(r.billing_required) === 1,
  unlimitedSlots: Number(r.unlimited_slots) === 1,
  paidQuantity: Number(r.paid_quantity),
  desiredQuantity: r.desired_quantity == null ? null : Number(r.desired_quantity),
  stripeCustomerId: r.stripe_customer_id == null ? null : String(r.stripe_customer_id),
  stripeSubscriptionId: r.stripe_subscription_id == null ? null : String(r.stripe_subscription_id),
  stripeSubscriptionItemId: r.stripe_subscription_item_id == null ? null : String(r.stripe_subscription_item_id),
  stripePriceId: r.stripe_price_id == null ? null : String(r.stripe_price_id),
  stripeStatus: r.stripe_status == null ? null : String(r.stripe_status),
  stripeCheckoutSessionId: r.stripe_checkout_session_id == null ? null : String(r.stripe_checkout_session_id),
  stripeCheckoutUrl: r.stripe_checkout_url == null ? null : String(r.stripe_checkout_url),
  customerEmail: r.customer_email == null ? null : String(r.customer_email),
  currentPeriodStart: r.current_period_start == null ? null : String(r.current_period_start),
  currentPeriodEnd: r.current_period_end == null ? null : String(r.current_period_end),
  trialEndsAt: r.trial_ends_at == null ? null : String(r.trial_ends_at),
  graceEndsAt: r.grace_ends_at == null ? null : String(r.grace_ends_at),
  pendingQuantityEffectiveAt: r.pending_quantity_effective_at == null ? null : String(r.pending_quantity_effective_at),
  lastSyncedAt: r.last_synced_at == null ? null : String(r.last_synced_at),
  lastError: r.last_error == null ? null : String(r.last_error),
  platformOverrideStatus: r.platform_override_status == null ? null : r.platform_override_status as 'suspended' | 'banned',
  platformOverrideReason: r.platform_override_reason == null ? null : String(r.platform_override_reason),
  platformOverrideBy: r.platform_override_by == null ? null : String(r.platform_override_by),
  platformOverrideAt: r.platform_override_at == null ? null : String(r.platform_override_at),
  cancelAtPeriodEnd: Number(r.cancel_at_period_end) === 1,
  cancelledAt: r.cancelled_at == null ? null : String(r.cancelled_at),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});

const slotRow = (r: any): VenomServerSlot => ({
  guildId: String(r.guild_id),
  serverId: String(r.server_id),
  status: r.status as VenomSlotStatus,
  activatedAt: r.activated_at == null ? null : String(r.activated_at),
  deactivatedAt: r.deactivated_at == null ? null : String(r.deactivated_at),
  billingPeriodEnd: r.billing_period_end == null ? null : String(r.billing_period_end),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});

export function getVenomSubscription(guildId: string): VenomSubscription | null {
  const row = getDatabase().prepare('SELECT * FROM venom_subscriptions WHERE guild_id=?').get(guildId);
  return row ? subscriptionRow(row) : null;
}

export function upsertVenomTenantOwner(
  guildId: string,
  discordUserId: string,
  kind: 'discord_guild_owner' | 'billing_owner' | 'support_admin',
): void {
  getDatabase().prepare(
    `INSERT INTO venom_tenant_owners(guild_id,discord_user_id,kind,verified_at)
     VALUES(?,?,?,datetime('now'))
     ON CONFLICT(guild_id,discord_user_id,kind) DO UPDATE SET verified_at=datetime('now')`,
  ).run(guildId, discordUserId, kind);
}

export function isVenomTenantOwner(guildId: string, discordUserId: string): boolean {
  return Boolean(getDatabase().prepare(
    `SELECT 1 FROM venom_tenant_owners
     WHERE guild_id=? AND discord_user_id=? AND kind IN ('discord_guild_owner','billing_owner','support_admin') LIMIT 1`,
  ).get(guildId, discordUserId));
}

export function ensurePendingVenomSubscription(guildId: string): VenomSubscription {
  getDatabase()
    .prepare(
      `INSERT INTO venom_subscriptions(guild_id, membership_status, billing_required, unlimited_slots, paid_quantity)
       VALUES(?, 'pending', 1, 0, 0)
       ON CONFLICT(guild_id) DO NOTHING`,
    )
    .run(guildId);
  return getVenomSubscription(guildId)!;
}

export type VenomSubscriptionPatch = Partial<{
  membershipStatus: VenomMembershipStatus;
  billingRequired: boolean;
  unlimitedSlots: boolean;
  paidQuantity: number;
  desiredQuantity: number | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  stripeSubscriptionItemId: string | null;
  stripePriceId: string | null;
  stripeStatus: string | null;
  stripeCheckoutSessionId: string | null;
  stripeCheckoutUrl: string | null;
  customerEmail: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  graceEndsAt: string | null;
  pendingQuantityEffectiveAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  platformOverrideStatus: 'suspended' | 'banned' | null;
  platformOverrideReason: string | null;
  platformOverrideBy: string | null;
  platformOverrideAt: string | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
}>;

const PATCH_COLUMNS: Record<keyof VenomSubscriptionPatch, string> = {
  membershipStatus: 'membership_status',
  billingRequired: 'billing_required',
  unlimitedSlots: 'unlimited_slots',
  paidQuantity: 'paid_quantity',
  desiredQuantity: 'desired_quantity',
  stripeCustomerId: 'stripe_customer_id',
  stripeSubscriptionId: 'stripe_subscription_id',
  stripeSubscriptionItemId: 'stripe_subscription_item_id',
  stripePriceId: 'stripe_price_id',
  stripeStatus: 'stripe_status',
  stripeCheckoutSessionId: 'stripe_checkout_session_id',
  stripeCheckoutUrl: 'stripe_checkout_url',
  customerEmail: 'customer_email',
  currentPeriodStart: 'current_period_start',
  currentPeriodEnd: 'current_period_end',
  trialEndsAt: 'trial_ends_at',
  graceEndsAt: 'grace_ends_at',
  pendingQuantityEffectiveAt: 'pending_quantity_effective_at',
  lastSyncedAt: 'last_synced_at',
  lastError: 'last_error',
  platformOverrideStatus: 'platform_override_status',
  platformOverrideReason: 'platform_override_reason',
  platformOverrideBy: 'platform_override_by',
  platformOverrideAt: 'platform_override_at',
  cancelAtPeriodEnd: 'cancel_at_period_end',
  cancelledAt: 'cancelled_at',
};

export function updateVenomSubscription(guildId: string, patch: VenomSubscriptionPatch): VenomSubscription {
  const current = getVenomSubscription(guildId) ?? ensurePendingVenomSubscription(guildId);
  const entries = (Object.entries(patch) as [keyof VenomSubscriptionPatch, unknown][])
    .filter(([, value]) => value !== undefined);
  if (!entries.length) return current;
  const assignments: string[] = [];
  const values: unknown[] = [];
  for (const [key, raw] of entries) {
    assignments.push(`${PATCH_COLUMNS[key]}=?`);
    values.push(typeof raw === 'boolean' ? (raw ? 1 : 0) : raw);
  }
  assignments.push("updated_at=datetime('now')");
  getDatabase().prepare(`UPDATE venom_subscriptions SET ${assignments.join(', ')} WHERE guild_id=?`).run(...values, guildId);
  return getVenomSubscription(guildId)!;
}

export function listVenomServerSlots(guildId: string): VenomServerSlot[] {
  return (getDatabase()
    .prepare('SELECT * FROM venom_server_slots WHERE guild_id=? ORDER BY created_at, server_id')
    .all(guildId) as any[]).map(slotRow);
}

export function getVenomServerSlot(guildId: string, serverId: string): VenomServerSlot | null {
  const row = getDatabase()
    .prepare('SELECT * FROM venom_server_slots WHERE guild_id=? AND server_id=?')
    .get(guildId, serverId);
  return row ? slotRow(row) : null;
}

export function upsertVenomServerSlot(guildId: string, serverId: string, status: VenomSlotStatus): VenomServerSlot {
  const active = status === 'active';
  getDatabase()
    .prepare(
      `INSERT INTO venom_server_slots(guild_id,server_id,status,activated_at,deactivated_at)
       VALUES(?,?,?,CASE WHEN ? THEN datetime('now') ELSE NULL END,NULL)
       ON CONFLICT(guild_id,server_id) DO UPDATE SET
         status=excluded.status,
         activated_at=CASE
           WHEN excluded.status='active' THEN COALESCE(venom_server_slots.activated_at,datetime('now'))
           ELSE venom_server_slots.activated_at
         END,
         deactivated_at=CASE
           WHEN excluded.status IN ('disabled','suspended','cancelled') THEN datetime('now')
           ELSE NULL
         END,
         updated_at=datetime('now')`,
    )
    .run(guildId, serverId, status, active ? 1 : 0);
  return getVenomServerSlot(guildId, serverId)!;
}

export function countActiveVenomServerSlots(guildId: string): number {
  const row = getDatabase()
    .prepare("SELECT COUNT(*) AS n FROM venom_server_slots WHERE guild_id=? AND status='active'")
    .get(guildId) as any;
  return Number(row?.n ?? 0);
}

/** Keep an unrestricted internal tenant's slot inventory synchronized after /server add. */
export function syncInternalVenomServerSlot(guildId: string, serverId: string): VenomServerSlot | null {
  const subscription = getVenomSubscription(guildId);
  if (!subscription || (subscription.membershipStatus !== 'internal' && !subscription.unlimitedSlots)) return null;
  return upsertVenomServerSlot(guildId, serverId, 'active');
}

/** Activate a newly persisted server for internal tenants or against paid capacity. */
export function activatePersistedVenomServerSlot(guildId: string, serverId: string): VenomServerSlot | null {
  const subscription = getVenomSubscription(guildId);
  if (!subscription) return null;
  if (subscription.membershipStatus === 'internal' || subscription.unlimitedSlots) {
    return upsertVenomServerSlot(guildId, serverId, 'active');
  }
  if (!['active', 'trialing', 'past_due'].includes(subscription.membershipStatus)) return null;
  const verifiedClaim = getDatabase().prepare(
    "SELECT 1 FROM venom_endpoint_claims WHERE guild_id=? AND server_id=? AND status='active' LIMIT 1",
  ).get(guildId, serverId);
  if (!verifiedClaim) return null;
  const existing = getVenomServerSlot(guildId, serverId);
  if (existing?.status === 'active') return existing;
  if (countActiveVenomServerSlots(guildId) >= subscription.paidQuantity) return null;
  return upsertVenomServerSlot(guildId, serverId, 'active');
}

export function reconcileVenomServerSlots(
  guildId: string,
  allowedQuantity: number,
  membershipStatus: VenomMembershipStatus,
): VenomServerSlot[] {
  const db = getDatabase();
  const reconcile = db.transaction(() => {
    db.prepare(
      `UPDATE venom_server_slots SET status='suspended',deactivated_at=datetime('now'),updated_at=datetime('now')
       WHERE guild_id=? AND status='active'
         AND NOT EXISTS (
           SELECT 1 FROM venom_endpoint_claims c
           WHERE c.guild_id=venom_server_slots.guild_id AND c.server_id=venom_server_slots.server_id AND c.status='active'
         )`,
    ).run(guildId);
    const servers = db.prepare(
      `SELECT s.id, CASE WHEN vs.status='active' THEN 0 ELSE 1 END AS priority
       FROM servers s
       INNER JOIN venom_endpoint_claims c ON c.guild_id=s.guild_id AND c.server_id=s.id AND c.status='active'
       LEFT JOIN venom_server_slots vs ON vs.guild_id=s.guild_id AND vs.server_id=s.id
       WHERE s.guild_id=? ORDER BY priority, s.created_at, s.id`,
    ).all(guildId) as Array<{ id: string }>;
    const enabled = membershipStatus === 'active' || membershipStatus === 'trialing' || membershipStatus === 'past_due';
    servers.forEach((server, index) => {
      const status: VenomSlotStatus = enabled && index < allowedQuantity ? 'active'
        : membershipStatus === 'cancelled' ? 'cancelled'
          : 'suspended';
      upsertVenomServerSlot(guildId, server.id, status);
    });
  });
  reconcile();
  return listVenomServerSlots(guildId);
}

export function getAvailableVenomServerSlots(guildId: string): number | null {
  const subscription = getVenomSubscription(guildId);
  if (!subscription) return 0;
  if (subscription.unlimitedSlots || subscription.membershipStatus === 'internal') return null;
  const pendingDesiredQuantity = subscription.desiredQuantity;
  const renewalCapacity = subscription.pendingQuantityEffectiveAt && pendingDesiredQuantity != null && pendingDesiredQuantity > 0
    ? Math.min(subscription.paidQuantity, pendingDesiredQuantity)
    : subscription.paidQuantity;
  return Math.max(0, renewalCapacity - countActiveVenomServerSlots(guildId));
}

export type InternalBootstrapResult = {
  guildId: string;
  tenantFound: boolean;
  subscriptionCreatedOrUpdated: boolean;
  activeSlots: number;
};

/**
 * Promote configured platform guilds to an unrestricted internal membership and
 * mirror all already-persisted gameservers into active internal slots.
 *
 * This operation is intentionally idempotent and never creates a tenant row for
 * an unknown guild: the Discord guild must already be known to the installation.
 */
export function bootstrapInternalVenomTenants(guildIds: string[]): InternalBootstrapResult[] {
  const db = getDatabase();
  const unique = [...new Set(guildIds.map((id) => id.trim()).filter(Boolean))];
  const applyOne = db.transaction((guildId: string): InternalBootstrapResult => {
    const tenant = db.prepare('SELECT guild_id FROM tenants WHERE guild_id=?').get(guildId);
    if (!tenant) {
      return { guildId, tenantFound: false, subscriptionCreatedOrUpdated: false, activeSlots: 0 };
    }
    db.prepare(
      `INSERT INTO venom_subscriptions(
         guild_id,membership_status,billing_required,unlimited_slots,paid_quantity,desired_quantity,stripe_status
       ) VALUES(?, 'internal', 0, 1, 0, NULL, 'internal')
       ON CONFLICT(guild_id) DO UPDATE SET
         membership_status='internal', billing_required=0, unlimited_slots=1,
         desired_quantity=NULL, stripe_status='internal', cancelled_at=NULL,
         cancel_at_period_end=0, updated_at=datetime('now')`,
    ).run(guildId);
    db.prepare(
      `INSERT INTO venom_server_slots(guild_id,server_id,status,activated_at)
       SELECT guild_id,id,'active',datetime('now') FROM servers WHERE guild_id=?
       ON CONFLICT(guild_id,server_id) DO UPDATE SET
         status='active', activated_at=COALESCE(venom_server_slots.activated_at,datetime('now')),
         deactivated_at=NULL, updated_at=datetime('now')`,
    ).run(guildId);
    return {
      guildId,
      tenantFound: true,
      subscriptionCreatedOrUpdated: true,
      activeSlots: countActiveVenomServerSlots(guildId),
    };
  });
  return unique.map((guildId) => applyOne(guildId));
}

export type VenomBillingEventSummary = {
  stripeEventId: string;
  eventType: string;
  status: string;
  attemptCount: number;
  error: string | null;
  receivedAt: string;
  processedAt: string | null;
};

export function listVenomBillingEvents(guildId: string, limit = 10): VenomBillingEventSummary[] {
  return (getDatabase().prepare(
    `SELECT stripe_event_id,event_type,status,attempt_count,error,received_at,processed_at
     FROM venom_billing_events WHERE guild_id=? ORDER BY received_at DESC LIMIT ?`,
  ).all(guildId, Math.max(1, Math.min(25, limit))) as any[]).map((row) => ({
    stripeEventId: String(row.stripe_event_id), eventType: String(row.event_type), status: String(row.status),
    attemptCount: Number(row.attempt_count), error: row.error == null ? null : String(row.error),
    receivedAt: String(row.received_at), processedAt: row.processed_at == null ? null : String(row.processed_at),
  }));
}

export function setVenomPlatformOverride(input: {
  guildId: string;
  status: 'suspended' | 'banned' | null;
  reason?: string | null;
  actorId: string;
}): VenomSubscription {
  const current = getVenomSubscription(input.guildId);
  if (!current) throw new Error('VenomBot tenant membership was not found.');
  if (current.membershipStatus === 'internal') throw new Error('Internal tenants cannot receive platform billing overrides.');
  return updateVenomSubscription(input.guildId, {
    membershipStatus: input.status ?? current.membershipStatus,
    platformOverrideStatus: input.status,
    platformOverrideReason: input.status ? input.reason?.slice(0, 500) || 'Platform owner action' : null,
    platformOverrideBy: input.status ? input.actorId : null,
    platformOverrideAt: input.status ? new Date().toISOString() : null,
  });
}

export type VenomPlatformConfig = {
  stripeAccountId: string | null;
  stripeLivemode: boolean | null;
  stripeProductId: string | null;
  stripePriceId: string | null;
  stripePortalConfigurationId: string | null;
  monthlyPriceCents: number;
  currency: string;
  trialDays: number;
  graceDays: number;
  verifiedAt: string | null;
};

export function getVenomPlatformConfig(): VenomPlatformConfig {
  const r = getDatabase().prepare('SELECT * FROM venom_platform_config WHERE id=1').get() as any;
  if (!r) throw new Error('VenomBot platform configuration is missing. Run migrations.');
  return {
    stripeAccountId: r.stripe_account_id == null ? null : String(r.stripe_account_id),
    stripeLivemode: r.stripe_livemode == null ? null : Number(r.stripe_livemode) === 1,
    stripeProductId: r.stripe_product_id == null ? null : String(r.stripe_product_id),
    stripePriceId: r.stripe_price_id == null ? null : String(r.stripe_price_id),
    stripePortalConfigurationId: r.stripe_portal_configuration_id == null ? null : String(r.stripe_portal_configuration_id),
    monthlyPriceCents: Number(r.monthly_price_cents),
    currency: String(r.currency),
    trialDays: Number(r.trial_days),
    graceDays: Number(r.grace_days),
    verifiedAt: r.verified_at == null ? null : String(r.verified_at),
  };
}

export function updateVenomPlatformConfig(patch: Partial<{
  stripeAccountId: string | null;
  stripeLivemode: boolean | null;
  stripeProductId: string | null;
  stripePriceId: string | null;
  stripePortalConfigurationId: string | null;
  monthlyPriceCents: number;
  currency: string;
  trialDays: number;
  graceDays: number;
  verifiedAt: string | null;
}>): VenomPlatformConfig {
  const columns: Record<string, string> = {
    stripeAccountId: 'stripe_account_id', stripeLivemode: 'stripe_livemode', stripeProductId: 'stripe_product_id',
    stripePriceId: 'stripe_price_id', stripePortalConfigurationId: 'stripe_portal_configuration_id', monthlyPriceCents: 'monthly_price_cents', currency: 'currency',
    trialDays: 'trial_days', graceDays: 'grace_days', verifiedAt: 'verified_at',
  };
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
  if (entries.length) {
    const values = entries.map(([, value]) => typeof value === 'boolean' ? (value ? 1 : 0) : value);
    const sql = entries.map(([key]) => `${columns[key]}=?`).join(', ');
    getDatabase().prepare(`UPDATE venom_platform_config SET ${sql}, updated_at=datetime('now') WHERE id=1`).run(...values);
  }
  return getVenomPlatformConfig();
}

export function listVenomSubscriptionsForSync(limit = 100): VenomSubscription[] {
  return (getDatabase().prepare(
    `SELECT * FROM venom_subscriptions
     WHERE stripe_subscription_id IS NOT NULL AND membership_status <> 'internal'
     ORDER BY COALESCE(last_synced_at,'1970-01-01'), updated_at LIMIT ?`,
  ).all(Math.max(1, Math.min(500, limit))) as any[]).map(subscriptionRow);
}

export function listVenomPendingCheckoutSessions(limit = 100): VenomSubscription[] {
  return (getDatabase().prepare(
    `SELECT * FROM venom_subscriptions
     WHERE stripe_checkout_session_id IS NOT NULL AND stripe_subscription_id IS NULL
       AND membership_status='pending'
     ORDER BY updated_at LIMIT ?`,
  ).all(Math.max(1, Math.min(500, limit))) as any[]).map(subscriptionRow);
}

export function beginVenomBillingEvent(input: {
  stripeEventId: string;
  guildId?: string | null;
  eventType: string;
  eventCreated?: number | null;
  livemode?: boolean | null;
  objectId?: string | null;
  payload?: Record<string, unknown>;
}): boolean {
  const db = getDatabase();
  return db.transaction(() => {
    const inserted = db.prepare(
      `INSERT OR IGNORE INTO venom_billing_events(
         stripe_event_id,guild_id,event_type,status,payload_redacted,event_created,livemode,object_id,
         attempt_count,last_attempt_at
       ) VALUES(?,?,?,'processing',?,?,?,?,1,datetime('now'))`,
    ).run(
      input.stripeEventId, input.guildId ?? null, input.eventType, JSON.stringify(input.payload ?? {}),
      input.eventCreated ?? null, input.livemode == null ? null : input.livemode ? 1 : 0, input.objectId ?? null,
    );
    if (inserted.changes === 1) return true;
    const reclaimed = db.prepare(
      `UPDATE venom_billing_events
       SET status='processing',attempt_count=attempt_count+1,last_attempt_at=datetime('now'),next_retry_at=NULL,error=NULL
       WHERE stripe_event_id=? AND (
         status='received' OR
         (status='failed' AND (next_retry_at IS NULL OR next_retry_at <= datetime('now'))) OR
         (status='processing' AND last_attempt_at <= datetime('now','-5 minutes'))
       )`,
    ).run(input.stripeEventId);
    return reclaimed.changes === 1;
  })();
}

export function completeVenomBillingEvent(
  stripeEventId: string,
  status: 'processed' | 'ignored' | 'failed',
  error?: string | null,
): void {
  getDatabase().prepare(
    `UPDATE venom_billing_events
     SET status=?,error=?,processed_at=CASE WHEN ?='failed' THEN NULL ELSE datetime('now') END,
         next_retry_at=CASE WHEN ?='failed' THEN datetime('now','+1 minute') ELSE NULL END
     WHERE stripe_event_id=?`,
  ).run(status, error?.slice(0, 500) ?? null, status, status, stripeEventId);
}

export function findVenomSubscriptionByStripeId(id: string): VenomSubscription | null {
  const row = getDatabase().prepare(
    `SELECT * FROM venom_subscriptions
     WHERE stripe_subscription_id=? OR stripe_customer_id=? OR stripe_checkout_session_id=? LIMIT 1`,
  ).get(id, id, id);
  return row ? subscriptionRow(row) : null;
}

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  bootstrapInternalVenomTenants,
  activatePersistedVenomServerSlot,
  countActiveVenomServerSlots,
  ensurePendingVenomSubscription,
  getAvailableVenomServerSlots,
  getVenomServerSlot,
  getVenomSubscription,
  listVenomServerSlots,
  setVenomPlatformOverride,
  syncInternalVenomServerSlot,
  updateVenomSubscription,
  upsertVenomServerSlot,
} from '~/db/repositories/venom-saas.js';
import { getServer, upsertServerWithVenomSlot, VenomSlotUnavailableError } from '~/db/repositories/servers.js';
import {
  applyVenomEntitlementMode,
  authorizeVenomAccess,
  evaluateVenomAccess,
} from '~/saas/membership.js';
import { existsSync, unlinkSync } from 'node:fs';

const TEST_DB = '/tmp/rb-venom-membership-test.sqlite';
const INTERNAL_GUILD = '123456789012345678';

function seedTenant(guildId: string, displayName = 'Guild'): void {
  getDatabase().prepare('INSERT INTO tenants(guild_id,display_name) VALUES(?,?)').run(guildId, displayName);
}

function seedServer(guildId: string, id: string): void {
  getDatabase()
    .prepare('INSERT INTO servers(id,guild_id,label,host,port,password) VALUES(?,?,?,?,?,?)')
    .run(id, guildId, id, '127.0.0.1', 28016, 'secret');
}

function seedVerifiedClaim(guildId: string, serverId: string): void {
  const sessionId = `ob_${guildId}_${serverId}`;
  getDatabase().prepare(
    `INSERT INTO venom_onboarding_sessions(id,guild_id,discord_user_id,state,server_id,signed_token_hash,expires_at,completed_at)
     VALUES(?,?,?,'completed',?,?,datetime('now','+1 day'),datetime('now'))`,
  ).run(sessionId, guildId, '907231041167716352', serverId, `hash_${guildId}_${serverId}`);
  getDatabase().prepare(
    `INSERT INTO venom_endpoint_claims(host_fingerprint,guild_id,onboarding_session_id,server_id,normalized_host,port,status,verified_by)
     VALUES(?,?,?,?,?,?,'active',?)`,
  ).run(`${guildId}_${serverId}`.padEnd(64, '0').slice(0, 64), guildId, sessionId, serverId, '127.0.0.1', 28016, '907231041167716352');
}

beforeEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) {
    const path = `${TEST_DB}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
  runMigrations(initDatabase(TEST_DB));
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) {
    const path = `${TEST_DB}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

describe('VenomBot SaaS schema', () => {
  it('creates every Phase 1 SaaS table idempotently', () => {
    runMigrations(getDatabase());
    const names = (getDatabase()
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'venom_%' ORDER BY name")
      .all() as { name: string }[]).map((row) => row.name);
    expect(names).toEqual([
      'venom_billing_events',
      'venom_connect_accounts',
      'venom_connect_dashboard_capabilities',
      'venom_connect_events',
      'venom_connect_onboarding_links',
      'venom_control_centers',
      'venom_endpoint_claims',
      'venom_onboarding_sessions',
      'venom_platform_config',
      'venom_secret_versions',
      'venom_server_claims',
      'venom_server_slots',
      'venom_subscriptions',
      'venom_tenant_owners',
    ]);
  });

  it('enforces membership and slot status constraints', () => {
    seedTenant('g1');
    ensurePendingVenomSubscription('g1');
    expect(() => getDatabase().prepare("UPDATE venom_subscriptions SET membership_status='pirated' WHERE guild_id='g1'").run()).toThrow();
    expect(() => updateVenomSubscription('g1', { paidQuantity: -1 })).toThrow();
  });
});

describe('Example Internal Guild internal bootstrap', () => {
  it('makes the immutable guild ID internal, unlimited and mirrors existing servers', () => {
    seedTenant(INTERNAL_GUILD, 'Example Internal Guild');
    seedServer(INTERNAL_GUILD, 'main');
    seedServer(INTERNAL_GUILD, 'staging');

    const [result] = bootstrapInternalVenomTenants([INTERNAL_GUILD]);
    const subscription = getVenomSubscription(INTERNAL_GUILD)!;
    expect(result).toEqual({
      guildId: INTERNAL_GUILD,
      tenantFound: true,
      subscriptionCreatedOrUpdated: true,
      activeSlots: 2,
    });
    expect(subscription.membershipStatus).toBe('internal');
    expect(subscription.billingRequired).toBe(false);
    expect(subscription.unlimitedSlots).toBe(true);
    expect(subscription.stripeStatus).toBe('internal');
    expect(getAvailableVenomServerSlots(INTERNAL_GUILD)).toBeNull();
    expect(listVenomServerSlots(INTERNAL_GUILD).map((slot) => [slot.serverId, slot.status])).toEqual([
      ['main', 'active'],
      ['staging', 'active'],
    ]);
  });

  it('is idempotent, deduplicates configured IDs and repairs a suspended internal slot', () => {
    seedTenant(INTERNAL_GUILD, 'Example Internal Guild');
    seedServer(INTERNAL_GUILD, 'main');
    bootstrapInternalVenomTenants([INTERNAL_GUILD]);
    upsertVenomServerSlot(INTERNAL_GUILD, 'main', 'suspended');

    const results = bootstrapInternalVenomTenants([INTERNAL_GUILD, INTERNAL_GUILD]);
    expect(results).toHaveLength(1);
    expect(getVenomServerSlot(INTERNAL_GUILD, 'main')?.status).toBe('active');
    expect(countActiveVenomServerSlots(INTERNAL_GUILD)).toBe(1);
  });

  it('does not invent a tenant row for an unknown configured guild', () => {
    const [result] = bootstrapInternalVenomTenants(['999999999999999999']);
    expect(result.tenantFound).toBe(false);
    expect(getVenomSubscription('999999999999999999')).toBeNull();
  });

  it('activates a newly persisted gameserver immediately for an internal tenant', () => {
    seedTenant(INTERNAL_GUILD);
    bootstrapInternalVenomTenants([INTERNAL_GUILD]);
    seedServer(INTERNAL_GUILD, 'new-server');
    expect(syncInternalVenomServerSlot(INTERNAL_GUILD, 'new-server')?.status).toBe('active');
    expect(countActiveVenomServerSlots(INTERNAL_GUILD)).toBe(1);
  });

  it('always authorizes internal membership independent of slot quantity', () => {
    seedTenant(INTERNAL_GUILD);
    bootstrapInternalVenomTenants([INTERNAL_GUILD]);
    const decision = authorizeVenomAccess(
      { guildId: INTERNAL_GUILD, serverId: 'any-internal-server', action: 'background' },
      'enforce',
    );
    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBe('internal');
    expect(decision.availableSlots).toBeNull();
  });
});

describe('membership and gameserver-slot decisions', () => {
  beforeEach(() => {
    seedTenant('g1');
    seedServer('g1', 's1');
    seedServer('g1', 's2');
    seedVerifiedClaim('g1', 's1');
    seedVerifiedClaim('g1', 's2');
    ensurePendingVenomSubscription('g1');
    updateVenomSubscription('g1', {
      membershipStatus: 'active',
      paidQuantity: 2,
      stripeStatus: 'active',
    });
  });

  it('consumes paid capacity when a customer persists a new gameserver', () => {
    updateVenomSubscription('g1', { paidQuantity: 1 });
    expect(activatePersistedVenomServerSlot('g1', 's1')?.status).toBe('active');
    expect(activatePersistedVenomServerSlot('g1', 's2')).toBeNull();
    expect(countActiveVenomServerSlots('g1')).toBe(1);
  });

  it('refuses to activate a commercial server without an active verified endpoint claim', () => {
    seedServer('g1', 'unverified');
    updateVenomSubscription('g1', { paidQuantity: 3 });
    expect(activatePersistedVenomServerSlot('g1', 'unverified')).toBeNull();
  });

  it('persists and consumes a paid slot atomically under a capacity race', () => {
    updateVenomSubscription('g1', { paidQuantity: 1 });
    activatePersistedVenomServerSlot('g1', 's1');
    const input = { id: 's3', label: 'third', host: '127.0.0.3', port: 28018, password: 'secret' };
    expect(() => upsertServerWithVenomSlot('g1', input, true)).toThrow(VenomSlotUnavailableError);
    expect(getServer('g1', 's3')).toBeNull();
    expect(getVenomServerSlot('g1', 's3')).toBeNull();
  });

  it('allows provisioning only while a paid slot is available', () => {
    upsertVenomServerSlot('g1', 's1', 'active');
    expect(getAvailableVenomServerSlots('g1')).toBe(1);
    expect(evaluateVenomAccess({ guildId: 'g1', action: 'provision' }).permitted).toBe(true);

    upsertVenomServerSlot('g1', 's2', 'active');
    const full = evaluateVenomAccess({ guildId: 'g1', action: 'provision' });
    expect(full.permitted).toBe(false);
    expect(full.reason).toBe('slot_limit_reached');
    expect(full.availableSlots).toBe(0);
  });

  it('requires an active slot for operations and background work', () => {
    upsertVenomServerSlot('g1', 's1', 'active');
    expect(evaluateVenomAccess({ guildId: 'g1', serverId: 's1', action: 'operate' }).permitted).toBe(true);

    expect(evaluateVenomAccess({ guildId: 'g1', serverId: 's2', action: 'background' }).reason).toBe('server_slot_missing');
    upsertVenomServerSlot('g1', 's2', 'pending_payment');
    expect(evaluateVenomAccess({ guildId: 'g1', serverId: 's2', action: 'operate' }).reason).toBe('server_slot_inactive');
  });

  it('allows existing paid work while past_due but blocks new provisioning', () => {
    upsertVenomServerSlot('g1', 's1', 'active');
    updateVenomSubscription('g1', { membershipStatus: 'past_due' });
    expect(evaluateVenomAccess({ guildId: 'g1', serverId: 's1', action: 'background' }).permitted).toBe(true);
    expect(evaluateVenomAccess({ guildId: 'g1', action: 'provision' }).reason).toBe('past_due_no_provisioning');
  });

  it('limits grace/suspended/cancelled tenants to read and billing access', () => {
    for (const status of ['grace', 'suspended', 'cancelled'] as const) {
      updateVenomSubscription('g1', { membershipStatus: status });
      expect(evaluateVenomAccess({ guildId: 'g1', action: 'read' }).permitted).toBe(true);
      expect(evaluateVenomAccess({ guildId: 'g1', action: 'billing' }).permitted).toBe(true);
      expect(evaluateVenomAccess({ guildId: 'g1', action: 'operate' }).permitted).toBe(false);
    }
  });

  it('allows only billing while pending and denies everything when banned', () => {
    updateVenomSubscription('g1', { membershipStatus: 'pending' });
    expect(evaluateVenomAccess({ guildId: 'g1', action: 'billing' }).permitted).toBe(true);
    expect(evaluateVenomAccess({ guildId: 'g1', action: 'read' }).reason).toBe('membership_pending');

    updateVenomSubscription('g1', { membershipStatus: 'banned' });
    expect(evaluateVenomAccess({ guildId: 'g1', action: 'billing' }).reason).toBe('membership_banned');
  });

  it('observe reports wouldDeny without blocking; enforce blocks', () => {
    updateVenomSubscription('g1', { membershipStatus: 'suspended' });
    const decision = evaluateVenomAccess({ guildId: 'g1', action: 'background' });
    expect(applyVenomEntitlementMode(decision, 'observe')).toMatchObject({ allowed: true, wouldDeny: true });
    expect(applyVenomEntitlementMode(decision, 'enforce')).toMatchObject({ allowed: false, wouldDeny: true });
    expect(applyVenomEntitlementMode(decision, 'off')).toMatchObject({ allowed: true, wouldDeny: false, reason: 'mode_off' });
  });

  it('hard-denies explicit platform restrictions even while rollout mode is observe', () => {
    setVenomPlatformOverride({ guildId: 'g1', status: 'suspended', reason: 'support action', actorId: '907231041167716352' });
    expect(authorizeVenomAccess({ guildId: 'g1', serverId: 's1', action: 'background' }, 'observe'))
      .toMatchObject({ allowed: false, wouldDeny: true });
    expect(authorizeVenomAccess({ guildId: 'g1', action: 'billing' }, 'observe'))
      .toMatchObject({ allowed: true });
  });

  it('cascades a deleted gameserver into its slot', () => {
    upsertVenomServerSlot('g1', 's1', 'active');
    getDatabase().prepare("DELETE FROM servers WHERE guild_id='g1' AND id='s1'").run();
    expect(getVenomServerSlot('g1', 's1')).toBeNull();
  });
});

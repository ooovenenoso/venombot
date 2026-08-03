import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  ensurePendingVenomSubscription,
  getAvailableVenomServerSlots,
  getVenomSubscription,
  listVenomServerSlots,
  setVenomPlatformOverride,
  updateVenomPlatformConfig,
} from '~/db/repositories/venom-saas.js';
import { VenomBillingService } from '~/saas/billing-service.js';
import type { VenomStripeSubscription } from '~/saas/stripe-client.js';
import { existsSync, unlinkSync } from 'node:fs';

const TEST_DB = '/tmp/rb-venom-billing-test.sqlite';
const GUILD = '999999999999999999';
const logger = { warn: vi.fn(), info: vi.fn(), debug: vi.fn() } as any;

function seed(): void {
  const db = getDatabase();
  db.prepare('INSERT INTO tenants(guild_id,display_name) VALUES(?,?)').run(GUILD, 'Customer');
  for (const id of ['s1', 's2', 's3']) {
    db.prepare('INSERT INTO servers(id,guild_id,label,host,port,password) VALUES(?,?,?,?,?,?)')
      .run(id, GUILD, id, '127.0.0.1', 28016, 'secret');
    db.prepare(
      `INSERT INTO venom_onboarding_sessions(id,guild_id,discord_user_id,state,server_id,signed_token_hash,expires_at,completed_at)
       VALUES(?,?,?,'completed',?,?,datetime('now','+1 day'),datetime('now'))`,
    ).run(`ob_${id}`, GUILD, '907231041167716352', id, `hash_${id}`);
    db.prepare(
      `INSERT INTO venom_endpoint_claims(host_fingerprint,guild_id,onboarding_session_id,server_id,normalized_host,port,status,verified_by)
       VALUES(?,?,?,?,?,?,'active',?)`,
    ).run(id.padEnd(64, '0'), GUILD, `ob_${id}`, id, '127.0.0.1', 28016, '907231041167716352');
  }
  updateVenomPlatformConfig({
    stripeProductId: 'prod_venom', stripePriceId: 'price_venom', stripePortalConfigurationId: 'bpc_venom', monthlyPriceCents: 1500,
    currency: 'usd', trialDays: 7, graceDays: 0,
  });
}

function stripeSubscription(overrides: Partial<VenomStripeSubscription> = {}): VenomStripeSubscription {
  return {
    id: 'sub_1', customerId: 'cus_1', status: 'active', itemId: 'si_1', itemCount: 1,
    priceId: 'price_venom', priceCurrency: 'usd', priceUnitAmount: 1500, priceInterval: 'month', quantity: 2, livemode: false,
    currentPeriodStart: '2026-07-01T00:00:00.000Z', currentPeriodEnd: '2026-08-01T00:00:00.000Z',
    trialEnd: null, cancelAtPeriodEnd: false, cancelledAt: null, metadata: { guild_id: GUILD }, ...overrides,
  };
}

function makeClient(stripe = stripeSubscription()): any {
  const state = { stripe };
  return {
    state,
    verifyAccount: vi.fn().mockResolvedValue({ accountId: 'acct_1', livemode: false, label: 'test' }),
    createProduct: vi.fn().mockResolvedValue({ id: 'prod_venom' }),
    createMonthlyPrice: vi.fn().mockResolvedValue({ id: 'price_venom' }),
    createSubscriptionCheckout: vi.fn().mockResolvedValue({
      id: 'cs_1', url: 'https://checkout.stripe.test/cs_1', status: 'open', customerId: null, subscriptionId: null,
    }),
    retrieveCheckoutSession: vi.fn().mockResolvedValue({
      id: 'cs_1', url: 'https://checkout.stripe.test/cs_1', status: 'open', customerId: null, subscriptionId: null,
    }),
    retrieveSubscription: vi.fn().mockImplementation(async () => state.stripe),
    updateSubscriptionQuantity: vi.fn().mockImplementation(async (input: any) => { state.stripe = { ...state.stripe, quantity: input.quantity }; }),
    setCancelAtPeriodEnd: vi.fn().mockImplementation(async () => { state.stripe = { ...state.stripe, cancelAtPeriodEnd: true }; return state.stripe; }),
    createPortalSession: vi.fn().mockResolvedValue({ url: 'https://billing.stripe.test/portal' }),
  };
}

function service(client: any): VenomBillingService {
  return new VenomBillingService(client, {
    monthlyPriceCents: 1500, currency: 'usd', trialDays: 7, graceDays: 0,
    publicBaseUrl: 'https://venom.test', pollIntervalMs: 30_000,
  }, logger);
}

beforeEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) {
    const path = `${TEST_DB}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
  runMigrations(initDatabase(TEST_DB));
  seed();
  vi.clearAllMocks();
});

afterEach(() => closeDatabase());

describe('VenomBot subscription billing service', () => {
  it('creates and persists one subscription checkout with slot quantity', async () => {
    const client = makeClient();
    const result = await service(client).createCheckout({ guildId: GUILD, ownerId: '907231041167716352', quantity: 3 });
    expect(result).toEqual({ url: 'https://checkout.stripe.test/cs_1', reused: false, expiresAt: null });
    expect(client.createSubscriptionCheckout).toHaveBeenCalledWith(expect.objectContaining({
      guildId: GUILD, priceId: 'price_venom', quantity: 3, trialDays: 7,
      successUrl: 'https://venom.test/venom/billing/success?session_id={CHECKOUT_SESSION_ID}',
    }));
    expect(getVenomSubscription(GUILD)).toMatchObject({
      desiredQuantity: 3, stripeCheckoutSessionId: 'cs_1', stripeCheckoutUrl: 'https://checkout.stripe.test/cs_1',
    });
  });

  it('reuses an existing open checkout instead of creating a duplicate', async () => {
    const client = makeClient();
    const billing = service(client);
    await billing.createCheckout({ guildId: GUILD, ownerId: 'owner', quantity: 1 });
    const second = await billing.createCheckout({ guildId: GUILD, ownerId: 'owner', quantity: 1 });
    expect(second.reused).toBe(true);
    expect(client.createSubscriptionCheckout).toHaveBeenCalledTimes(1);
  });

  it('activates exactly the paid number of gameservers from Stripe authority', async () => {
    const client = makeClient(stripeSubscription({ status: 'trialing', quantity: 2, trialEnd: '2026-07-24T00:00:00.000Z' }));
    const updated = await service(client).syncSubscriptionById(GUILD, 'sub_1');
    expect(updated).toMatchObject({ membershipStatus: 'trialing', paidQuantity: 2, stripeCustomerId: 'cus_1' });
    expect(listVenomServerSlots(GUILD).map((slot) => [slot.serverId, slot.status])).toEqual([
      ['s1', 'active'], ['s2', 'active'], ['s3', 'suspended'],
    ]);
  });

  it('keeps a platform ban authoritative across Stripe polling until explicitly cleared', async () => {
    const client = makeClient();
    const billing = service(client);
    await billing.syncSubscriptionById(GUILD, 'sub_1');
    setVenomPlatformOverride({ guildId: GUILD, status: 'banned', reason: 'abuse review', actorId: '907231041167716352' });
    await billing.syncSubscriptionById(GUILD, 'sub_1');
    expect(getVenomSubscription(GUILD)).toMatchObject({ membershipStatus: 'banned', platformOverrideStatus: 'banned' });
    expect(listVenomServerSlots(GUILD).every((slot) => slot.status === 'suspended')).toBe(true);
    setVenomPlatformOverride({ guildId: GUILD, status: null, actorId: '907231041167716352' });
    await billing.reconcileGuild(GUILD);
    expect(getVenomSubscription(GUILD)).toMatchObject({ membershipStatus: 'active', platformOverrideStatus: null });
  });

  it('reactivates a restricted pre-checkout tenant back to pending without Stripe', async () => {
    ensurePendingVenomSubscription(GUILD);
    setVenomPlatformOverride({ guildId: GUILD, status: 'suspended', reason: 'manual review', actorId: '907231041167716352' });
    const updated = await service(makeClient()).clearPlatformOverride(GUILD, '907231041167716352');
    expect(updated).toMatchObject({ membershipStatus: 'pending', platformOverrideStatus: null });
  });

  it('suspends immediately after payment failure when grace is zero', async () => {
    const client = makeClient(stripeSubscription({ status: 'active', quantity: 2 }));
    const billing = service(client);
    await billing.syncSubscriptionById(GUILD, 'sub_1');
    client.state.stripe = stripeSubscription({ status: 'past_due', quantity: 2 });
    const updated = await billing.syncSubscriptionById(GUILD, 'sub_1');
    expect(updated.membershipStatus).toBe('suspended');
    expect(listVenomServerSlots(GUILD).every((slot) => slot.status === 'suspended')).toBe(true);
  });

  it('increases quantity immediately using Stripe proration', async () => {
    const client = makeClient();
    const billing = service(client);
    await billing.syncSubscriptionById(GUILD, 'sub_1');
    const updated = await billing.addSlots(GUILD, 2);
    expect(client.updateSubscriptionQuantity).toHaveBeenCalledWith(expect.objectContaining({
      itemId: 'si_1', quantity: 4, prorationBehavior: 'always_invoice',
    }));
    expect(updated.paidQuantity).toBe(4);
  });

  it('does not grant an unpaid pending slot increase when Stripe keeps authoritative quantity unchanged', async () => {
    const client = makeClient(stripeSubscription({ status: 'active', quantity: 1 }));
    client.updateSubscriptionQuantity.mockImplementation(async () => undefined);
    const billing = service(client);
    await billing.syncSubscriptionById(GUILD, 'sub_1');
    const updated = await billing.addSlots(GUILD, 1);
    expect(client.updateSubscriptionQuantity).toHaveBeenCalledWith(expect.objectContaining({ quantity: 2, prorationBehavior: 'always_invoice' }));
    expect(updated.paidQuantity).toBe(1);
    expect(getAvailableVenomServerSlots(GUILD)).toBe(0);
    expect(listVenomServerSlots(GUILD).filter((slot) => slot.status === 'active').map((slot) => slot.serverId)).toEqual(['s1']);
  });

  it('schedules reductions at period end without an immediate Stripe mutation', async () => {
    const client = makeClient();
    const billing = service(client);
    await billing.syncSubscriptionById(GUILD, 'sub_1');
    expect(() => billing.scheduleSlotReduction(GUILD, 1)).toThrow(/Remove or disable 1 gameserver/);
    getDatabase().prepare("UPDATE venom_server_slots SET status='suspended' WHERE guild_id=? AND server_id='s2'").run(GUILD);
    const updated = billing.scheduleSlotReduction(GUILD, 1);
    expect(updated).toMatchObject({ desiredQuantity: 1, pendingQuantityEffectiveAt: '2026-08-01T00:00:00.000Z' });
    expect(getAvailableVenomServerSlots(GUILD)).toBe(0);
    expect(client.updateSubscriptionQuantity).not.toHaveBeenCalled();
    const cancelled = billing.scheduleSlotReduction(GUILD, updated.paidQuantity);
    expect(cancelled).toMatchObject({ desiredQuantity: 2, pendingQuantityEffectiveAt: null });
    expect(getAvailableVenomServerSlots(GUILD)).toBe(1);
  });

  it('fails closed when Stripe violates the one-item, Price, metadata, or quantity invariant', async () => {
    for (const invalid of [
      { priceId: 'price_foreign' },
      { itemCount: 2 },
      { metadata: { guild_id: 'other-guild' } },
      { quantity: 0 },
    ]) {
      const client = makeClient(stripeSubscription(invalid as Partial<VenomStripeSubscription>));
      await expect(service(client).syncSubscriptionById(GUILD, 'sub_1')).rejects.toThrow();
      expect(getVenomSubscription(GUILD)?.membershipStatus).toBe('suspended');
    }
  });

  it('processes relevant webhook events idempotently', async () => {
    const client = makeClient();
    const billing = service(client);
    await billing.syncSubscriptionById(GUILD, 'sub_1');
    const event = { id: 'evt_1', type: 'customer.subscription.updated', data: { object: { id: 'sub_1', metadata: { guild_id: GUILD } } } };
    await expect(billing.handleWebhookEvent(event)).resolves.toBe('processed');
    await expect(billing.handleWebhookEvent(event)).resolves.toBe('duplicate');
  });

  it('reclaims a failed webhook event and reconciles it on retry', async () => {
    const client = makeClient();
    const billing = service(client);
    await billing.syncSubscriptionById(GUILD, 'sub_1');
    const event = { id: 'evt_retry', created: 1_721_234_567, livemode: false, type: 'invoice.payment_failed', data: { object: { id: 'in_1', object: 'invoice', subscription: 'sub_1' } } };
    client.retrieveSubscription.mockRejectedValueOnce(new Error('temporary Stripe outage'));
    await expect(billing.handleWebhookEvent(event)).rejects.toThrow('temporary Stripe outage');
    getDatabase().prepare("UPDATE venom_billing_events SET next_retry_at=datetime('now','-1 minute') WHERE stripe_event_id=?").run(event.id);
    await expect(billing.handleWebhookEvent(event)).resolves.toBe('processed');
    expect(getDatabase().prepare('SELECT status,attempt_count,event_created,livemode,object_id FROM venom_billing_events WHERE stripe_event_id=?').get(event.id))
      .toMatchObject({ status: 'processed', attempt_count: 2, event_created: 1_721_234_567, livemode: 0, object_id: 'in_1' });
  });

  it('rejects billing for the internal platform tenant', async () => {
    getDatabase().prepare("INSERT INTO venom_subscriptions(guild_id,membership_status,billing_required,unlimited_slots) VALUES(?,'internal',0,1)").run(GUILD);
    await expect(service(makeClient()).createCheckout({ guildId: GUILD, ownerId: 'owner', quantity: 1 }))
      .rejects.toThrow(/do not require billing/);
  });
});

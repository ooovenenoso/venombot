import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import type { Logger } from 'pino';
import {
  StripeConnectClient,
  StripeConnectApiError,
  mapAccountSnapshot,
  validateStripeAccountLinkUrl,
} from '~/saas/connect-client.js';
import { ConnectService } from '~/saas/connect-service.js';
import {
  closeDatabase,
  getDatabase,
  initDatabase,
  __resetDatabaseForTests,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  __resetEnvForTests,
  loadEnv,
} from '~/env.js';

const noopLogger = (() => {
  const base: any = { level: 30, info() {}, warn() {}, error() {}, debug() {} };
  base.child = () => base;
  return base as Logger;
})();

function buildSignature(secret: string, rawBody: string, ts = Math.floor(Date.now() / 1000)): string {
  const signed = `${ts}.${rawBody}`;
  const v1 = createHmac('sha256', secret).update(signed, 'utf8').digest('hex');
  return `t=${ts},v1=${v1}`;
}

describe('StripeConnectClient', () => {
  it('treats Stripe account-link expires_at as an absolute Unix timestamp', async () => {
    const client = new StripeConnectClient({ platformApiKey: 'platf...ey', webhookSecret: null, logger: noopLogger });
    const expiresAt = Math.floor(Date.now() / 1000) + 1800;
    (client as any).request = vi.fn(async () => ({ url: 'https://connect.stripe.com/setup/test', expires_at: expiresAt }));

    const link = await client.createAccountLink('acct_x', 'https://app.test/refresh', 'https://app.test/return');

    expect(link.expiresAt).toBe(expiresAt);
  });

  it('only accepts HTTPS Stripe-hosted account links', () => {
    expect(validateStripeAccountLinkUrl('https://connect.stripe.com/setup/s/test')).toBe('https://connect.stripe.com/setup/s/test');
    for (const url of [
      'javascript:alert(1)',
      'http://connect.stripe.com/setup/test',
      '//connect.stripe.com/setup/test',
      'https://connect.stripe.com.evil.example/setup/test',
      'https://connect.stripe.com@evil.example/setup/test',
      'not-a-url',
    ]) expect(() => validateStripeAccountLinkUrl(url)).toThrow();
  });

  it('checks country support before web onboarding', async () => {
    const client = new StripeConnectClient({ platformApiKey: 'platf...ey', webhookSecret: null, logger: noopLogger });
    const request = vi.fn(async () => ({ id: 'US' }));
    (client as any).request = request;

    expect(await client.isCountrySupported('us')).toBe(true);
    expect(request).toHaveBeenCalledWith('GET', '/country_specs/US');
    expect(await client.isCountrySupported('Puerto Rico')).toBe(false);
  });

  it('requests Stripe country specs without unsupported query parameters', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      JSON.stringify({ id: 'US', default_currency: 'usd' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    try {
      const client = new StripeConnectClient({
        apiBase: 'https://api.stripe.test/v1',
        platformApiKey: 'sk_' + 'test',
        webhookSecret: null,
        logger: noopLogger,
      });
      expect(await client.isCountrySupported('US')).toBe(true);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://api.stripe.test/v1/country_specs/US',
        expect.objectContaining({ method: 'GET' }),
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('returns false when Stripe explicitly rejects an account country', async () => {
    const client = new StripeConnectClient({ platformApiKey: 'platf...ey', webhookSecret: null, logger: noopLogger });
    (client as any).request = vi.fn(async () => { throw new StripeConnectApiError(404, 'resource_missing', 'No country spec'); });
    expect(await client.isCountrySupported('PR')).toBe(false);
  });

  it('retrieves an existing platform Checkout session for safe reuse', async () => {
    const client = new StripeConnectClient({ platformApiKey: 'platform-test-key', webhookSecret: null, logger: noopLogger });
    (client as any).request = vi.fn(async () => ({
      id: 'cs_existing', url: 'https://checkout.stripe.test/existing', status: 'open',
      amount_total: 2500, currency: 'usd', payment_intent: 'pi_existing',
    }));

    const session = await client.retrieveDestinationCheckout('cs_existing');

    expect(session).toMatchObject({ id: 'cs_existing', status: 'open', amountTotalCents: 2500, paymentIntentId: 'pi_existing' });
  });

  it('creates destination refunds with transfer and fee reversal', async () => {
    const client = new StripeConnectClient({ platformApiKey: 'platform-test-key', webhookSecret: null, logger: noopLogger });
    const request = vi.fn(async () => ({ id: 're_connect', status: 'succeeded' }));
    (client as any).request = request;

    const refund = await client.refundDestinationPayment('pi_connect', 'agp_connect');

    expect(refund).toEqual({ id: 're_connect', status: 'succeeded' });
    const call = (request as any).mock.calls[0] as any[];
    const params = call[2] as URLSearchParams;
    expect(params.get('reverse_transfer')).toBe('true');
    expect(params.get('refund_application_fee')).toBe('true');
    expect(call[4]).toBe('connect-refund:agp_connect');
  });

  it('never creates an application fee larger than the Checkout total', async () => {
    const client = new StripeConnectClient({ platformApiKey: 'platform-test-key', webhookSecret: null, logger: noopLogger });
    (client as any).request = vi.fn(async (_method: string, _path: string, params: URLSearchParams) => {
      expect(params.get('payment_intent_data[application_fee_amount]')).toBe('2000');
      return { id: 'cs_x', url: 'https://checkout.stripe.test/x', status: 'open', amount_total: 2000, currency: 'usd' };
    });

    await client.createDestinationCheckout({
      amountCents: 2000,
      currency: 'usd',
      productName: 'Test',
      successUrl: 'https://app.test/success',
      cancelUrl: 'https://app.test/cancel',
      applicationFeeBps: 60_000,
      stripeAccountId: 'acct_x',
    });
  });

  it('rejects events when no secret is configured', () => {
    const client = new StripeConnectClient({ platformApiKey: 'sk_test_x', webhookSecret: null, logger: noopLogger });
    const result = client.verifyWebhookSignature('{}', 't=1,v1=x', null);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('webhook secret not configured');
  });

  it('rejects malformed signature headers', () => {
    const client = new StripeConnectClient({ platformApiKey: 'sk_test_x', webhookSecret: 'whsec_x', logger: noopLogger });
    expect(client.verifyWebhookSignature('{}', '').ok).toBe(false);
    expect(client.verifyWebhookSignature('{}', 'foo=bar').ok).toBe(false);
  });

  it('accepts events whose signature matches the configured secret', () => {
    const client = new StripeConnectClient({ platformApiKey: 'sk_test_x', webhookSecret: 'whsec_secret', logger: noopLogger });
    const body = JSON.stringify({ id: 'evt_test', type: 'account.updated', account: 'acct_x' });
    const sig = buildSignature('whsec_secret', body);
    const result = client.verifyWebhookSignature(body, sig);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.event.id).toBe('evt_test');
  });

  it('accepts events with multiple v1 signatures where one matches', () => {
    const client = new StripeConnectClient({ platformApiKey: 'sk_test_x', webhookSecret: 'whsec_secret', logger: noopLogger });
    const body = JSON.stringify({ id: 'evt_multi' });
    const now = Math.floor(Date.now() / 1000);
    const good = createHmac('sha256', 'whsec_secret').update(`${now}.${body}`, 'utf8').digest('hex');
    const bad = createHmac('sha256', 'whsec_other').update(`${now}.${body}`, 'utf8').digest('hex');
    const result = client.verifyWebhookSignature(body, `t=${now},v1=${bad},v1=${good}`);
    expect(result.ok).toBe(true);
  });

  it('rejects events whose timestamp is more than 300 s in the past', () => {
    const client = new StripeConnectClient({ platformApiKey: 'sk_test_x', webhookSecret: 'whsec_secret', logger: noopLogger });
    const old = Math.floor(Date.now() / 1000) - 600;
    const body = JSON.stringify({ id: 'evt_old' });
    const sig = buildSignature('whsec_secret', body, old);
    const result = client.verifyWebhookSignature(body, sig);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('timestamp_out_of_tolerance');
  });

  it('rejects events whose timestamp is more than 300 s in the future', () => {
    const client = new StripeConnectClient({ platformApiKey: 'sk_test_x', webhookSecret: 'whsec_secret', logger: noopLogger });
    const future = Math.floor(Date.now() / 1000) + 600;
    const body = JSON.stringify({ id: 'evt_future' });
    const sig = buildSignature('whsec_secret', body, future);
    const result = client.verifyWebhookSignature(body, sig);
    expect(result.ok).toBe(false);
  });

  it('rejects events whose signature was generated for a different payload', () => {
    const client = new StripeConnectClient({ platformApiKey: 'sk_test_x', webhookSecret: 'whsec_secret', logger: noopLogger });
    const sig = buildSignature('whsec_secret', JSON.stringify({ id: 'evt_real' }));
    const result = client.verifyWebhookSignature(JSON.stringify({ id: 'evt_other' }), sig);
    expect(result.ok).toBe(false);
  });

  it('rejects events signed with a different secret', () => {
    const client = new StripeConnectClient({ platformApiKey: 'sk_test_x', webhookSecret: 'whsec_secret', logger: noopLogger });
    const sig = buildSignature('whsec_other', JSON.stringify({ id: 'evt_x' }));
    const result = client.verifyWebhookSignature(JSON.stringify({ id: 'evt_x' }), sig);
    expect(result.ok).toBe(false);
  });

  it('uses an explicit override secret when supplied', () => {
    const client = new StripeConnectClient({ platformApiKey: 'sk_test_x', webhookSecret: 'whsec_secret', logger: noopLogger });
    const body = JSON.stringify({ id: 'evt_test' });
    const sig = buildSignature('whsec_overriden', body);
    const result = client.verifyWebhookSignature(body, sig, 'whsec_overriden');
    expect(result.ok).toBe(true);
  });

  it('flags connected accounts with currently_due requirements as restricted', () => {
    const snap = mapAccountSnapshot({
      id: 'acct_x', charges_enabled: false, payouts_enabled: false, details_submitted: false,
      requirements: { currently_due: ['individual.id_number'] },
      default_currency: 'usd',
    });
    expect(snap.onboardingState).toBe('restricted');
  });

  it('flags fully-enabled connected accounts as complete', () => {
    const snap = mapAccountSnapshot({
      id: 'acct_x', charges_enabled: true, payouts_enabled: true, details_submitted: true,
      capabilities: { card_payments: 'active', transfers: 'active' },
      default_currency: 'usd',
    });
    expect(snap.onboardingState).toBe('complete');
    expect(snap.chargesEnabled).toBe(true);
    expect(snap.payoutsEnabled).toBe(true);
  });

  it('flag disabled reason produces disabled state', () => {
    const snap = mapAccountSnapshot({
      id: 'acct_x', charges_enabled: true, payouts_enabled: true,
      requirements: { disabled_reason: 'rejected.fraud' },
      default_currency: 'usd',
    });
    expect(snap.onboardingState).toBe('disabled');
    expect(snap.requirementsDisabledReason).toBe('rejected.fraud');
  });
});

describe('Venom Connect schema', () => {
  const DB = '/tmp/venom-connect-test.sqlite';
  const GUILD = '888888888888888888';

  beforeEach(() => {
    process.env.DISCORD_TOKEN ||= 'test-token';
    process.env.HOME_GUILD_ID ||= '999999999999999999';
    process.env.DB_PATH = DB;
    __resetEnvForTests();
    __resetDatabaseForTests();
    initDatabase(DB);
    runMigrations(getDatabase());
    getDatabase().prepare('INSERT OR IGNORE INTO tenants(guild_id,display_name) VALUES(?,?)').run(GUILD, 'Test Guild');
  });

  afterEach(() => {
    closeDatabase();
    __resetEnvForTests();
    require('node:fs').rmSync(DB, { force: true });
    (require('node:fs') as typeof import('node:fs')).rmSync?.(`${DB}-wal`, { force: true });
    (require('node:fs') as typeof import('node:fs')).rmSync?.(`${DB}-shm`, { force: true });
  });

  it('creates connected account row idempotently', async () => {
    const repo = await import('~/db/repositories/venom-connect.js');
    const upsert = repo.upsertConnectAccount as (input: any) => void;
    upsert({
      guildId: GUILD,
      stripeAccountId: 'acct_test_1',
      onboardingState: 'pending',
      defaultCurrency: 'usd',
      country: 'US',
      email: 'test@example.com',
      applicationFeeBps: 1000,
    });
    upsert({
      guildId: GUILD,
      stripeAccountId: 'acct_test_1',
      onboardingState: 'complete',
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      defaultCurrency: 'usd',
      country: 'US',
      email: 'test@example.com',
      applicationFeeBps: 1000,
    });
    const found = (repo.getConnectAccount as (g: string) => any)(GUILD);
    expect(found.stripeAccountId).toBe('acct_test_1');
    expect(found.onboardingState).toBe('complete');
    expect(found.chargesEnabled).toBe(true);
  });

  it('refuses duplicate connected accounts across guilds', async () => {
    const repo = await import('~/db/repositories/venom-connect.js');
    (repo.upsertConnectAccount as any)({
      guildId: GUILD,
      stripeAccountId: 'acct_dup',
      onboardingState: 'pending',
      defaultCurrency: 'usd',
      country: 'US',
      email: 'test@example.com',
      applicationFeeBps: 1000,
    });
    const otherGuild = '777777777777777777';
    getDatabase().prepare('INSERT OR IGNORE INTO tenants(guild_id,display_name) VALUES(?,?)').run(otherGuild, 'Other');
    expect(() => (repo.upsertConnectAccount as any)({
      guildId: otherGuild,
      stripeAccountId: 'acct_dup',
      onboardingState: 'pending',
      defaultCurrency: 'usd',
      country: 'US',
      email: 'x@example.com',
      applicationFeeBps: 1000,
    })).toThrow();
  });

  it('disconnects but keeps the historical row', async () => {
    const repo = await import('~/db/repositories/venom-connect.js');
    (repo.upsertConnectAccount as any)({
      guildId: GUILD,
      stripeAccountId: 'acct_observability',
      onboardingState: 'complete',
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      defaultCurrency: 'usd',
      country: 'US',
      email: 'ops@example.com',
      applicationFeeBps: 1000,
    });
    (repo.disconnectConnectAccount as any)(GUILD, 'operator request');
    const row = (repo.getConnectAccount as any)(GUILD);
    expect(row.disconnectedAt).not.toBeNull();
    expect(row.disconnectedReason).toBe('operator request');
    expect(row.onboardingState).toBe('disabled');
  });

  it('rejects disconnecting a guild with no Connect account', async () => {
    const repo = await import('~/db/repositories/venom-connect.js');
    expect(() => (repo.disconnectConnectAccount as any)(GUILD, 'operator request')).toThrow('connect_account_not_found');
  });

  it('keeps consumed dashboard nonces across tenant deletion and recreation', async () => {
    const repo = await import('~/db/repositories/venom-connect.js');
    const nonce = 'a'.repeat(32);
    const expiresAt = Math.floor(Date.now() / 1000) + 900;
    expect((repo.claimConnectDashboardCapability as any)(GUILD, nonce, expiresAt)).toBe(true);
    expect((repo.claimConnectDashboardCapability as any)(GUILD, nonce, expiresAt)).toBe(false);

    getDatabase().prepare('DELETE FROM tenants WHERE guild_id = ?').run(GUILD);
    expect((repo.claimConnectDashboardCapability as any)(GUILD, 'b'.repeat(32), expiresAt)).toBe(false);
    getDatabase().prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'Recreated guild');
    expect((repo.claimConnectDashboardCapability as any)(GUILD, nonce, expiresAt)).toBe(false);
  });

  it('keeps an account disconnected when Stripe link creation fails during reconnect', async () => {
    const repo = await import('~/db/repositories/venom-connect.js');
    (repo.upsertConnectAccount as any)({
      guildId: GUILD, stripeAccountId: 'acct_reconnect_failure', onboardingState: 'complete',
      chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true,
      defaultCurrency: 'usd', country: 'US', email: 'ops@example.com', applicationFeeBps: 1000,
    });
    (repo.disconnectConnectAccount as any)(GUILD, 'operator request');
    const service = new ConnectService({
      enabled: true,
      platformApiKey: 'sk_test_connect_fixture',
      commerceLinkSecret: 'commerce-link-test-secret-with-enough-entropy',
    });
    vi.spyOn(service.getClient(), 'createAccountLink').mockRejectedValue(new Error('Stripe unavailable'));

    await expect(service.startOnboarding(GUILD, 'ops@example.com', 'US', 'https://venombot.example', true)).rejects.toThrow('Stripe unavailable');
    const row = (repo.getConnectAccount as any)(GUILD);
    expect(row.disconnectedAt).not.toBeNull();
    expect(row.onboardingState).toBe('disabled');
    expect(row.chargesEnabled).toBe(false);
  });

  it('requires an explicit operator reconnection to clear a disconnect', async () => {
    const repo = await import('~/db/repositories/venom-connect.js');
    (repo.upsertConnectAccount as any)({
      guildId: GUILD, stripeAccountId: 'acct_reconnect', onboardingState: 'complete',
      chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true,
      defaultCurrency: 'usd', applicationFeeBps: 1000,
    });
    (repo.disconnectConnectAccount as any)(GUILD, 'operator request');
    (repo.reconnectConnectAccount as any)(GUILD);

    const row = (repo.getConnectAccount as any)(GUILD);
    expect(row.disconnectedAt).toBeNull();
    expect(row.onboardingState).toBe('pending');
    expect(row.chargesEnabled).toBe(false);
    expect(row.payoutsEnabled).toBe(false);
  });

  it('does not reactivate an operator-disconnected account during webhook refresh', async () => {
    const repo = await import('~/db/repositories/venom-connect.js');
    (repo.upsertConnectAccount as any)({
      guildId: GUILD, stripeAccountId: 'acct_disabled', onboardingState: 'complete',
      chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true,
      defaultCurrency: 'usd', applicationFeeBps: 1000,
    });
    (repo.disconnectConnectAccount as any)(GUILD, 'operator request');
    (repo.upsertConnectAccount as any)({
      guildId: GUILD, stripeAccountId: 'acct_disabled', onboardingState: 'complete',
      chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true,
      defaultCurrency: 'usd', applicationFeeBps: 1000,
    });

    const row = (repo.getConnectAccount as any)(GUILD);
    expect(row.onboardingState).toBe('disabled');
    expect(row.chargesEnabled).toBe(false);
    expect(row.payoutsEnabled).toBe(false);
  });

  it('persists onboarding links and rejects expired ones', async () => {
    const repo = await import('~/db/repositories/venom-connect.js');
    const link = await (repo.saveOnboardingLink as any)({
      guildId: GUILD,
      stripeAccountId: 'acct_link',
      url: 'https://stripe.example/onboard',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    expect(link.id).toBeGreaterThan(0);
    expect(link.url).toBe('');
    const stored = getDatabase().prepare('SELECT url FROM venom_connect_onboarding_links WHERE id=?').get(link.id) as { url: string };
    expect(stored.url).toBe('');
    const fresh = await (repo.latestActiveOnboardingLink as any)(GUILD);
    expect(fresh).toBeNull();
  });

  it('idempotently records connect events by event_id', async () => {
    const repo = await import('~/db/repositories/venom-connect.js');
    const a = await (repo.recordConnectEvent as any)({
      eventId: 'evt_001',
      stripeAccountId: 'acct_x',
      eventType: 'account.updated',
      livemode: true,
      payloadHash: 'h1',
      payloadJson: '{}',
    });
    const b = await (repo.recordConnectEvent as any)({
      eventId: 'evt_001',
      stripeAccountId: 'acct_x',
      eventType: 'account.updated',
      livemode: true,
      payloadHash: 'h1',
      payloadJson: '{}',
    });
    expect(a.inserted).toBe(true);
    expect(b.inserted).toBe(false);
    expect(b.inFlight).toBe(true);
  });

  it('allows a failed Connect event to be claimed again while suppressing in-flight duplicates', async () => {
    const repo = await import('~/db/repositories/venom-connect.js');
    const input = {
      eventId: 'evt_retry', stripeAccountId: 'acct_x', eventType: 'account.updated',
      livemode: true, payloadHash: 'h-retry', payloadJson: '{}',
    };
    expect((repo.recordConnectEvent as any)(input).inserted).toBe(true);
    expect((repo.recordConnectEvent as any)(input).inserted).toBe(false);
    (repo.markConnectEventProcessed as any)('evt_retry', 'temporary Stripe failure');
    expect((repo.recordConnectEvent as any)(input).inserted).toBe(true);
  });
});

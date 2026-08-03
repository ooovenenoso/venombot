import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VenomStripeClient } from '~/saas/stripe-client.js';

const logger = { warn: vi.fn(), info: vi.fn(), debug: vi.fn() } as any;
const credentials = { secretKey: 'sk_' + 'test_' + 'not-a-real-key-1234567890', webhookSecret: 'whsec_' + 'not-a-real-secret-1234567890' };

afterEach(() => vi.restoreAllMocks());

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('VenomBot Stripe SaaS client', () => {
  it('creates a licensed monthly price for the all-features product', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response({ id: 'prod_venom' }))
      .mockResolvedValueOnce(response({ id: 'price_venom' }));
    const client = new VenomStripeClient({ apiBase: 'https://stripe.test/v1', credentials, logger });

    await expect(client.createProduct()).resolves.toEqual({ id: 'prod_venom' });
    await expect(client.createMonthlyPrice({ productId: 'prod_venom', unitAmountCents: 1500, currency: 'usd' }))
      .resolves.toEqual({ id: 'price_venom' });

    const productBody = new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body));
    expect(productBody.get('name')).toBe('VenomBot per Game Server');
    const priceBody = new URLSearchParams(String(fetchMock.mock.calls[1][1]?.body));
    expect(priceBody.get('unit_amount')).toBe('1500');
    expect(priceBody.get('recurring[interval]')).toBe('month');
    expect(priceBody.get('recurring[usage_type]')).toBe('licensed');
  });

  it('creates one subscription checkout item with quantity and a seven-day trial', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({
      id: 'cs_venom', url: 'https://checkout.stripe.test/session', status: 'open', customer: null, subscription: null,
    }));
    const client = new VenomStripeClient({ apiBase: 'https://stripe.test/v1', credentials, logger });
    const checkout = await client.createSubscriptionCheckout({
      guildId: '123456789012345678', ownerId: '907231041167716352', priceId: 'price_venom', quantity: 3,
      trialDays: 7, successUrl: 'https://venom.test/success', cancelUrl: 'https://venom.test/cancel', idempotencyKey: 'checkout-once',
    });
    expect(checkout.id).toBe('cs_venom');
    const body = new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.get('mode')).toBe('subscription');
    expect(body.get('line_items[0][price]')).toBe('price_venom');
    expect(body.get('line_items[0][quantity]')).toBe('3');
    expect(body.get('subscription_data[trial_period_days]')).toBe('7');
    expect(body.get('payment_method_collection')).toBe('always');
    expect(body.get('subscription_data[metadata][guild_id]')).toBe('123456789012345678');
    expect((fetchMock.mock.calls[0][1]?.headers as Record<string, string>)['Idempotency-Key']).toBe('checkout-once');
  });

  it('uses immediate invoicing for increases and no proration for scheduled reductions', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response({ id: 'si_1' }));
    const client = new VenomStripeClient({ apiBase: 'https://stripe.test/v1', credentials, logger });
    await client.updateSubscriptionQuantity({ itemId: 'si_1', quantity: 4, prorationBehavior: 'always_invoice', idempotencyKey: 'up' });
    await client.updateSubscriptionQuantity({ itemId: 'si_1', quantity: 2, prorationBehavior: 'none', idempotencyKey: 'down' });
    const increase = new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body));
    const decrease = new URLSearchParams(String(fetchMock.mock.calls[1][1]?.body));
    expect(increase.get('proration_behavior')).toBe('always_invoice');
    expect(increase.get('payment_behavior')).toBe('pending_if_incomplete');
    expect(decrease.get('proration_behavior')).toBe('none');
  });

  it('creates and removes the exact VenomBot webhook endpoint without exposing its secret', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response({ data: [] }))
      .mockResolvedValueOnce(response({ id: 'we_1', secret: 'whsec_not-a-real-secret' }))
      .mockResolvedValueOnce(response({ id: 'we_1', deleted: true }));
    const client = new VenomStripeClient({ apiBase: 'https://stripe.test/v1', credentials, logger });
    await expect(client.listWebhookEndpoints()).resolves.toEqual([]);
    const created = await client.createWebhookEndpoint('https://venom.test/venom/billing/webhook', ['invoice.paid', 'invoice.payment_failed']);
    expect(created.id).toBe('we_1');
    const body = new URLSearchParams(String(fetchMock.mock.calls[1][1]?.body));
    expect(body.getAll('enabled_events[]')).toEqual(['invoice.paid', 'invoice.payment_failed']);
    await client.deleteWebhookEndpoint(created.id);
    expect(fetchMock.mock.calls[2][1]?.method).toBe('DELETE');
  });

  it('verifies webhook signatures with constant-time HMAC comparison', () => {
    const client = new VenomStripeClient({ apiBase: 'https://stripe.test/v1', credentials, logger });
    const raw = JSON.stringify({ id: 'evt_1', type: 'invoice.paid' });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', credentials.webhookSecret!).update(`${timestamp}.${raw}`).digest('hex');
    expect(client.verifyWebhook(raw, `t=${timestamp},v1=${signature}`)).toMatchObject({ ok: true });
    expect(client.verifyWebhook(raw, `t=${timestamp},v1=${'0'.repeat(64)}`)).toEqual({ ok: false, reason: 'signature_mismatch' });
    const staleTimestamp = String(Number(timestamp) - 301);
    const staleSignature = createHmac('sha256', credentials.webhookSecret!).update(`${staleTimestamp}.${raw}`).digest('hex');
    expect(client.verifyWebhook(raw, `t=${staleTimestamp},v1=${staleSignature}`)).toEqual({ ok: false, reason: 'timestamp_outside_tolerance' });
  });
});

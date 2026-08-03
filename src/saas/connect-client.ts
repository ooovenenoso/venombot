import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Logger } from 'pino';
import { BRAND } from '../brand.js';

export type ConnectAccountSnapshot = {
  stripeAccountId: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  requirementsDisabledReason: string | null;
  defaultCurrency: string;
  country: string | null;
  email: string | null;
  payoutsScheduleInterval: string | null;
  onboardingState: 'pending' | 'restricted' | 'complete' | 'disabled';
  applicationFeeBps: number;
};

export type ConnectDestinationCheckoutInput = {
  amountCents: number;
  currency: string;
  productName: string;
  description?: string;
  metadata?: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
  applicationFeeBps: number;
  stripeAccountId: string;
  idempotencyKey?: string;
};

export type ConnectDestinationCheckoutResult = {
  id: string;
  url: string;
  status: string;
  amountTotalCents: number;
  currency: string;
  paymentIntentId: string | null;
};

export type ConnectClientOptions = {
  apiBase?: string | null;
  platformApiKey: string;
  webhookSecret: string | null;
  logger: Logger;
};

const STRIPE_API_VERSION_HEADER = '2024-06-20';

export class StripeConnectApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(`Stripe Connect ${status}: ${message}`);
    this.name = 'StripeConnectApiError';
  }
}

export function validateStripeAccountLinkUrl(raw: unknown): string {
  let url: URL;
  try { url = new URL(String(raw ?? '')); } catch { throw new Error('Stripe Connect account link omitted a valid URL'); }
  if (url.protocol !== 'https:' || url.hostname !== 'connect.stripe.com' || url.username || url.password) {
    throw new Error('Stripe Connect returned an untrusted account link URL');
  }
  return url.toString();
}

/**
 * Stripe Connect client operating from the VenomBot platform account.
 *  - account endpoint for Connect accounts (`/v1/accounts`, `/v1/accounts/{id}`)
 *  - Account Link creation (`/v1/account_links`)
 *  - destination-charge Checkout (`/v1/checkout/sessions` with `payment_intent_data.transfer_data.destination`)
 *  - webhook signature verification using STRIPE_CONNECT_WEBHOOK_SECRET (separate from the SaaS webhook)
 *
 * Per-account state is persisted by repositories/venom-connect.ts. This
 * client only sends Stripe API calls and never decides entitlement.
 */
export class StripeConnectClient {
  private apiBase: string;
  private platformApiKey: string;
  private webhookSecret: string | null;
  private log: Logger;

  constructor(opts: ConnectClientOptions) {
    this.apiBase = (opts.apiBase ?? 'https://api.stripe.com/v1').replace(/\/$/, '');
    this.platformApiKey = opts.platformApiKey;
    this.webhookSecret = opts.webhookSecret ?? null;
    this.log = opts.logger;
  }

  isConfigured(): boolean {
    return typeof this.platformApiKey === 'string' && this.platformApiKey.startsWith('sk_');
  }

  private async request(method: 'GET' | 'POST' | 'DELETE', path: string, params?: URLSearchParams, stripeAccountOverride?: string, idempotencyKey?: string): Promise<any> {
    const url = `${this.apiBase}${path}`;
    const headers: Record<string, string> = {
      Authorization: (() => { const c = 'Bearer '; return c + this.platformApiKey; })(),
      'User-Agent': `${BRAND.userAgent} (+connect-platform)`,
      'Stripe-Version': STRIPE_API_VERSION_HEADER,
    };
    if (stripeAccountOverride) headers['Stripe-Account'] = stripeAccountOverride;
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    let body: string | undefined;
    if (method === 'POST' || method === 'DELETE') {
      body = (params ?? new URLSearchParams()).toString();
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      headers['Content-Length'] = String(Buffer.byteLength(body));
    }
    const resp = await fetch(url, { method, headers, body });
    const text = await resp.text();
    let json: any;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    if (!resp.ok) {
      const message = typeof json?.error?.message === 'string' ? json.error.message : `HTTP ${resp.status}`;
      const code = typeof json?.error?.code === 'string' ? json.error.code : null;
      throw new StripeConnectApiError(resp.status, code, message);
    }
    return json;
  }

  private buildAccountUrlSearchParams(input: {
    type: 'express' | 'standard';
    country: string;
    email?: string;
    capabilities?: { card_payments?: boolean; transfers?: boolean };
  }): URLSearchParams {
    const params = new URLSearchParams();
    params.set('type', input.type);
    params.set('country', input.country);
    if (input.email) params.set('email', input.email);
    if (input.capabilities?.card_payments !== false) params.set('capabilities[card_payments][requested]', 'true');
    if (input.capabilities?.transfers !== false) params.set('capabilities[transfers][requested]', 'true');
    params.set('business_type', 'individual');
    params.set('metadata[managed_by]', 'venombot');
    params.set('metadata[product]', 'venombot-commerce');
    return params;
  }

  async createConnectedAccount(input: {
    country: string;
    email?: string;
    type?: 'express' | 'standard';
    idempotencyKey?: string;
  }): Promise<{ id: string }> {
    const params = this.buildAccountUrlSearchParams({ type: input.type ?? 'express', country: input.country, email: input.email });
    const json = await this.request('POST', '/accounts', params, undefined, input.idempotencyKey);
    return { id: String(json.id) };
  }

  async fetchAccount(stripeAccountId: string): Promise<ConnectAccountSnapshot> {
    const json = await this.request('GET', `/accounts/${encodeURIComponent(stripeAccountId)}`);
    return mapAccountSnapshot(json);
  }

  async isCountrySupported(country: string): Promise<boolean> {
    const normalized = country.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalized)) return false;
    try {
      await this.request('GET', `/country_specs/${encodeURIComponent(normalized)}`);
      return true;
    } catch (error) {
      if (error instanceof StripeConnectApiError && (error.status === 400 || error.status === 404)) return false;
      throw error;
    }
  }

  async createAccountLink(stripeAccountId: string, refreshUrl: string, returnUrl: string): Promise<{ url: string; expiresAt: number }> {
    const params = new URLSearchParams();
    params.set('account', stripeAccountId);
    params.set('refresh_url', refreshUrl);
    params.set('return_url', returnUrl);
    params.set('type', 'account_onboarding');
    const json = await this.request('POST', '/account_links', params);
    const expiresAt = Number(json.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= 0) {
      throw new Error('Stripe Connect account link omitted a valid expires_at timestamp');
    }
    return { url: validateStripeAccountLinkUrl(json.url), expiresAt };
  }

  async retrieveDestinationCheckout(sessionId: string): Promise<ConnectDestinationCheckoutResult> {
    const json = await this.request('GET', `/checkout/sessions/${encodeURIComponent(sessionId)}`);
    return {
      id: String(json.id),
      url: String(json.url ?? ''),
      status: String(json.status ?? 'open'),
      amountTotalCents: Number(json.amount_total ?? 0),
      currency: String(json.currency ?? 'usd'),
      paymentIntentId: json.payment_intent ? String(json.payment_intent) : null,
    };
  }

  async createDestinationCheckout(input: ConnectDestinationCheckoutInput): Promise<ConnectDestinationCheckoutResult> {
    const params = new URLSearchParams();
    params.set('mode', 'payment');
    params.set('success_url', input.successUrl);
    params.set('cancel_url', input.cancelUrl);
    params.set('payment_method_types[]', 'card');
    params.set('line_items[0][quantity]', '1');
    params.set('line_items[0][price_data][currency]', input.currency.toLowerCase());
    params.set('line_items[0][price_data][unit_amount]', String(Math.max(50, Math.floor(input.amountCents))));
    params.set('line_items[0][price_data][product_data][name]', input.productName.slice(0, 120));
    if (input.description) params.set('line_items[0][price_data][product_data][description]', input.description.slice(0, 500));
    if (input.metadata) {
      for (const [k, v] of Object.entries(input.metadata)) {
        params.set(`metadata[${k}]`, v);
        params.set(`payment_intent_data[metadata][${k}]`, v);
      }
    }
    params.set('payment_intent_data[transfer_data][destination]', input.stripeAccountId);
    const totalCents = Math.max(50, Math.floor(input.amountCents));
    const feeBps = Math.min(10_000, Math.max(0, Math.floor(input.applicationFeeBps)));
    const applicationFeeCents = Math.min(totalCents, Math.floor((totalCents * feeBps) / 10_000));
    params.set('payment_intent_data[application_fee_amount]', String(applicationFeeCents));
    params.set('payment_intent_data[on_behalf_of]', input.stripeAccountId);
    const proposalId = input.metadata?.proposal_id ?? 'unknown';
    const json = await this.request('POST', '/checkout/sessions', params, undefined, input.idempotencyKey ?? `connect-checkout:${proposalId}:initial`);
    return {
      id: String(json.id),
      url: String(json.url ?? ''),
      status: String(json.status ?? 'open'),
      amountTotalCents: Number(json.amount_total ?? input.amountCents),
      currency: String(json.currency ?? input.currency.toLowerCase()),
      paymentIntentId: json.payment_intent ? String(json.payment_intent) : null,
    };
  }

  async refundDestinationPayment(paymentIntentId: string, proposalId: string): Promise<{ id: string; status: string }> {
    const params = new URLSearchParams();
    params.set('payment_intent', paymentIntentId);
    params.set('reverse_transfer', 'true');
    params.set('refund_application_fee', 'true');
    const json = await this.request('POST', '/refunds', params, undefined, `connect-refund:${proposalId}`);
    return { id: String(json.id), status: String(json.status ?? 'pending') };
  }

  /**
   * Verify a Connect webhook signature against the configured secret.
   *
   * Hardening parity with src/saas/stripe-client.ts: HMAC-SHA256, 300 s
   * timestamp tolerance, multi-v1 signature support, and timing-safe
   * equality. A captured body is useless after 5 minutes.
   */
  verifyWebhookSignature(rawBody: string, signatureHeader: string, overrideSecret: string | null = null): { ok: true; event: any } | { ok: false; reason: string } {
    const secret = overrideSecret ?? this.webhookSecret;
    if (!secret) return { ok: false, reason: 'webhook secret not configured' };
    if (!signatureHeader) return { ok: false, reason: 'missing signature header' };
    const parts = signatureHeader.split(',').reduce<Record<string, string[]>>((acc, p) => {
      const idx = p.indexOf('=');
      if (idx <= 0) return acc;
      const k = p.slice(0, idx).trim();
      const v = p.slice(idx + 1).trim();
      if (!acc[k]) acc[k] = [];
      acc[k].push(v);
      return acc;
    }, {});
    const t = parts.t?.[0];
    const v1s = parts.v1 ?? [];
    if (!t || v1s.length === 0) return { ok: false, reason: 'malformed signature header' };
    const tsMs = Number(t) * 1000;
    if (!Number.isFinite(tsMs)) return { ok: false, reason: 'malformed timestamp' };
    const skew = Math.abs(Date.now() - tsMs);
    if (skew > 300_000) return { ok: false, reason: 'timestamp_out_of_tolerance' };
    const signedPayload = `${t}.${rawBody}`;
    const expected = createHmac('sha256', secret).update(signedPayload, 'utf8').digest('hex');
    const expectedBuf = Buffer.from(expected, 'utf8');
    let matched = false;
    for (const v1 of v1s) {
      if (v1.length !== expectedBuf.length) continue;
      if (timingSafeEqual(expectedBuf, Buffer.from(v1, 'utf8'))) {
        matched = true;
        break;
      }
    }
    if (!matched) return { ok: false, reason: 'invalid signature' };
    try {
      return { ok: true, event: JSON.parse(rawBody) };
    } catch {
      return { ok: false, reason: 'malformed payload' };
    }
  }
}

export function mapAccountSnapshot(json: any, applicationFeeBps = 1000): ConnectAccountSnapshot {
  const caps = json?.capabilities ?? {};
  const cardPayments = caps?.card_payments === 'active';
  const transfers = caps?.transfers === 'active';
  return {
    stripeAccountId: String(json.id),
    chargesEnabled: Boolean(json.charges_enabled) && cardPayments,
    payoutsEnabled: Boolean(json.payouts_enabled),
    detailsSubmitted: Boolean(json.details_submitted),
    requirementsDisabledReason: json?.requirements?.disabled_reason ?? null,
    defaultCurrency: String(json.default_currency ?? 'usd'),
    country: json.country ?? null,
    email: json.email ?? null,
    payoutsScheduleInterval: json?.settings?.payouts?.schedule?.interval ?? null,
    onboardingState: deriveOnboardingState(json),
    applicationFeeBps,
  };
}

function deriveOnboardingState(json: any): 'pending' | 'restricted' | 'complete' | 'disabled' {
  if (!json) return 'pending';
  if (json.charges_enabled && json.payouts_enabled && json.details_submitted) return 'complete';
  if (Array.isArray(json?.requirements?.currently_due) && json.requirements.currently_due.length > 0) return 'restricted';
  if (json?.requirements?.disabled_reason) return 'disabled';
  return 'pending';
}

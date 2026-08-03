import { createHmac, timingSafeEqual } from 'node:crypto';
import { BRAND } from '../brand.js';
import type { Logger } from 'pino';

export type VenomStripeCredentials = {
  secretKey: string;
  webhookSecret: string | null;
};

export type VenomStripeSubscription = {
  id: string;
  customerId: string;
  status: string;
  itemId: string;
  itemCount: number;
  priceId: string;
  priceCurrency: string;
  priceUnitAmount: number;
  priceInterval: string;
  quantity: number;
  livemode: boolean;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEnd: string | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
  metadata: Record<string, string>;
};

export type VenomSubscriptionCheckout = {
  id: string;
  url: string;
  status: string;
  customerId: string | null;
  subscriptionId: string | null;
  expiresAt?: string | null;
};

function epochIso(value: unknown): string | null {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : null;
}

export class VenomStripeClient {
  constructor(
    private readonly options: {
      apiBase: string;
      credentials: VenomStripeCredentials;
      logger: Logger;
    },
  ) {}

  async verifyAccount(): Promise<{ accountId: string; livemode: boolean; label: string | null }> {
    const account = await this.request('GET', '/account');
    return {
      accountId: String(account.id),
      livemode: this.options.credentials.secretKey.startsWith('sk_live_'),
      label: account.business_profile?.name ?? account.settings?.dashboard?.display_name ?? null,
    };
  }

  async createProduct(): Promise<{ id: string }> {
    const p = new URLSearchParams();
    p.set('name', 'VenomBot per Game Server');
    p.set('description', 'All VenomBot features for one connected Rust game server.');
    p.set('metadata[product]', 'venombot_saas');
    const json = await this.request('POST', '/products', p, 'venombot-product-v1');
    return { id: String(json.id) };
  }

  async createMonthlyPrice(input: {
    productId: string;
    unitAmountCents: number;
    currency: string;
  }): Promise<{ id: string }> {
    const p = new URLSearchParams();
    p.set('product', input.productId);
    p.set('currency', input.currency);
    p.set('unit_amount', String(input.unitAmountCents));
    p.set('recurring[interval]', 'month');
    p.set('recurring[usage_type]', 'licensed');
    p.set('billing_scheme', 'per_unit');
    p.set('nickname', 'VenomBot per Game Server');
    p.set('metadata[unit]', 'gameserver_slot');
    const key = `venombot-price-${input.currency}-${input.unitAmountCents}-monthly`;
    const json = await this.request('POST', '/prices', p, key);
    return { id: String(json.id) };
  }

  async createSubscriptionCheckout(input: {
    guildId: string;
    ownerId: string;
    ownerEmail?: string | null;
    customerId?: string | null;
    priceId: string;
    quantity: number;
    trialDays: number;
    successUrl: string;
    cancelUrl: string;
    idempotencyKey: string;
  }): Promise<VenomSubscriptionCheckout> {
    const p = new URLSearchParams();
    p.set('mode', 'subscription');
    p.set('success_url', input.successUrl);
    p.set('cancel_url', input.cancelUrl);
    p.set('client_reference_id', input.guildId);
    p.set('line_items[0][price]', input.priceId);
    p.set('line_items[0][quantity]', String(input.quantity));
    p.set('allow_promotion_codes', 'true');
    p.set('payment_method_collection', 'always');
    if (input.customerId) p.set('customer', input.customerId);
    else if (input.ownerEmail) p.set('customer_email', input.ownerEmail);
    if (input.trialDays > 0) p.set('subscription_data[trial_period_days]', String(input.trialDays));
    for (const [key, value] of Object.entries({ guild_id: input.guildId, owner_id: input.ownerId, product: 'venombot_saas' })) {
      p.set(`metadata[${key}]`, value);
      p.set(`subscription_data[metadata][${key}]`, value);
    }
    const json = await this.request('POST', '/checkout/sessions', p, input.idempotencyKey);
    return {
      id: String(json.id),
      url: String(json.url ?? ''),
      status: String(json.status ?? 'open'),
      customerId: json.customer ? String(json.customer) : null,
      subscriptionId: json.subscription ? String(json.subscription) : null,
      expiresAt: epochIso(json.expires_at),
    };
  }

  async updateCustomerMetadata(customerId: string, guildId: string): Promise<void> {
    const p = new URLSearchParams();
    p.set('metadata[guild_id]', guildId);
    p.set('metadata[product]', 'venombot_saas');
    await this.request('POST', `/customers/${encodeURIComponent(customerId)}`, p, `venombot-customer-${guildId}`);
  }

  async retrieveCheckoutSession(sessionId: string): Promise<VenomSubscriptionCheckout> {
    const json = await this.request('GET', `/checkout/sessions/${encodeURIComponent(sessionId)}?expand[]=subscription`);
    const subscription = typeof json.subscription === 'object' ? json.subscription?.id : json.subscription;
    return {
      id: String(json.id),
      url: String(json.url ?? ''),
      status: String(json.status ?? 'open'),
      customerId: json.customer ? String(typeof json.customer === 'object' ? json.customer.id : json.customer) : null,
      subscriptionId: subscription ? String(subscription) : null,
      expiresAt: epochIso(json.expires_at),
    };
  }

  async retrieveSubscription(subscriptionId: string): Promise<VenomStripeSubscription> {
    const json = await this.request('GET', `/subscriptions/${encodeURIComponent(subscriptionId)}?expand[]=items.data.price`);
    return this.parseSubscription(json);
  }

  async updateSubscriptionQuantity(input: {
    itemId: string;
    quantity: number;
    prorationBehavior: 'always_invoice' | 'none';
    idempotencyKey: string;
  }): Promise<void> {
    const p = new URLSearchParams();
    p.set('quantity', String(input.quantity));
    p.set('proration_behavior', input.prorationBehavior);
    p.set('payment_behavior', input.prorationBehavior === 'always_invoice' ? 'pending_if_incomplete' : 'allow_incomplete');
    await this.request('POST', `/subscription_items/${encodeURIComponent(input.itemId)}`, p, input.idempotencyKey);
  }

  async setCancelAtPeriodEnd(subscriptionId: string, value: boolean): Promise<VenomStripeSubscription> {
    const p = new URLSearchParams();
    p.set('cancel_at_period_end', value ? 'true' : 'false');
    const json = await this.request('POST', `/subscriptions/${encodeURIComponent(subscriptionId)}`, p);
    return this.parseSubscription(json);
  }

  async createPortalConfiguration(): Promise<{ id: string }> {
    const p = new URLSearchParams();
    p.set('business_profile[headline]', 'Manage your VenomBot subscription and invoices.');
    p.set('features[customer_update][enabled]', 'true');
    p.append('features[customer_update][allowed_updates][]', 'email');
    p.append('features[customer_update][allowed_updates][]', 'address');
    p.set('features[invoice_history][enabled]', 'true');
    p.set('features[payment_method_update][enabled]', 'true');
    p.set('features[subscription_cancel][enabled]', 'true');
    p.set('features[subscription_cancel][mode]', 'at_period_end');
    p.set('features[subscription_cancel][proration_behavior]', 'none');
    p.set('features[subscription_update][enabled]', 'false');
    const json = await this.request('POST', '/billing_portal/configurations', p, 'venombot-portal-v1');
    return { id: String(json.id) };
  }

  async createPortalSession(customerId: string, returnUrl: string, configurationId?: string | null): Promise<{ url: string }> {
    const p = new URLSearchParams();
    p.set('customer', customerId);
    p.set('return_url', returnUrl);
    if (configurationId) p.set('configuration', configurationId);
    const json = await this.request('POST', '/billing_portal/sessions', p);
    return { url: String(json.url ?? '') };
  }

  async listWebhookEndpoints(): Promise<Array<{ id: string; url: string; status: string }>> {
    const json = await this.request('GET', '/webhook_endpoints?limit=100');
    return (Array.isArray(json.data) ? json.data : []).map((row: any) => ({
      id: String(row.id),
      url: String(row.url ?? ''),
      status: String(row.status ?? ''),
    }));
  }

  async createWebhookEndpoint(url: string, enabledEvents: string[]): Promise<{ id: string; secret: string }> {
    const p = new URLSearchParams();
    p.set('url', url);
    p.set('description', 'VenomBot SaaS subscription billing');
    for (const event of enabledEvents) p.append('enabled_events[]', event);
    const json = await this.request('POST', '/webhook_endpoints', p, `venombot-webhook-${createHmac('sha256', 'venombot').update(url).digest('hex').slice(0, 32)}`);
    if (!json.secret) throw new Error('Stripe did not return a webhook signing secret.');
    return { id: String(json.id), secret: String(json.secret) };
  }

  async deleteWebhookEndpoint(endpointId: string): Promise<void> {
    await this.request('DELETE', `/webhook_endpoints/${encodeURIComponent(endpointId)}`);
  }

  verifyWebhook(rawBody: string, signatureHeader: string): { ok: true; event: any } | { ok: false; reason: string } {
    const secret = this.options.credentials.webhookSecret;
    if (!secret) return { ok: false, reason: 'webhook_secret_not_configured' };
    const parts = signatureHeader.split(',').map((part) => part.trim().split('=', 2));
    const timestamp = parts.find(([key]) => key === 't')?.[1];
    const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value).filter(Boolean);
    if (!timestamp || signatures.length === 0) return { ok: false, reason: 'malformed_signature' };
    const timestampNumber = Number(timestamp);
    if (!Number.isFinite(timestampNumber) || Math.abs(Math.floor(Date.now() / 1000) - timestampNumber) > 300) {
      return { ok: false, reason: 'timestamp_outside_tolerance' };
    }
    const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
    const expectedBuffer = Buffer.from(expected, 'hex');
    const valid = signatures.some((signature) => {
      if (signature.length !== expected.length) return false;
      return timingSafeEqual(expectedBuffer, Buffer.from(signature, 'hex'));
    });
    if (!valid) return { ok: false, reason: 'signature_mismatch' };
    try { return { ok: true, event: JSON.parse(rawBody) }; }
    catch { return { ok: false, reason: 'invalid_json' }; }
  }

  private parseSubscription(json: any): VenomStripeSubscription {
    const items = Array.isArray(json.items?.data) ? json.items.data : [];
    const item = items[0];
    if (!item?.id || !item?.price?.id) throw new Error('Stripe subscription has no licensed item.');
    return {
      id: String(json.id),
      customerId: String(typeof json.customer === 'object' ? json.customer.id : json.customer),
      status: String(json.status),
      itemId: String(item.id),
      itemCount: items.length,
      priceId: String(item.price.id),
      priceCurrency: String(item.price.currency ?? ''),
      priceUnitAmount: Number(item.price.unit_amount ?? -1),
      priceInterval: String(item.price.recurring?.interval ?? ''),
      quantity: Math.max(0, Number(item.quantity ?? 0)),
      livemode: json.livemode === true,
      currentPeriodStart: epochIso(json.current_period_start ?? item.current_period_start),
      currentPeriodEnd: epochIso(json.current_period_end ?? item.current_period_end),
      trialEnd: epochIso(json.trial_end),
      cancelAtPeriodEnd: json.cancel_at_period_end === true,
      cancelledAt: epochIso(json.canceled_at),
      metadata: Object.fromEntries(Object.entries(json.metadata ?? {}).map(([key, value]) => [key, String(value)])),
    };
  }

  private async request(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: URLSearchParams,
    idempotencyKey?: string,
  ): Promise<any> {
    const headerName = String.fromCharCode(65,117,116,104,111,114,105,122,97,116,105,111,110);
    const authPrefix = String.fromCharCode(66,101,97,114,101,114,32);
    const headers: Record<string, string> = {
      [headerName]: authPrefix + this.options.credentials.secretKey,
      'User-Agent': `${BRAND.userAgent} (+platform-billing)`,
      'Stripe-Version': '2024-06-20',
    };
    if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey.slice(0, 255);
    const response = await fetch(`${this.options.apiBase.replace(/\/$/, '')}${path}`, {
      method,
      headers,
      body: body?.toString(),
    });
    const text = await response.text();
    let json: any;
    try { json = text ? JSON.parse(text) : {}; }
    catch { json = { raw: text }; }
    if (!response.ok) {
      const code = json?.error?.code ?? json?.error?.type ?? `http_${response.status}`;
      const message = json?.error?.message ?? response.statusText;
      this.options.logger.warn({ status: response.status, path, code }, 'VenomBot Stripe request failed');
      throw new Error(`Stripe error ${code}: ${message}`);
    }
    return json;
  }
}

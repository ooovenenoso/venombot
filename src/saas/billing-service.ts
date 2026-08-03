import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import {
  beginVenomBillingEvent,
  completeVenomBillingEvent,
  countActiveVenomServerSlots,
  ensurePendingVenomSubscription,
  findVenomSubscriptionByStripeId,
  getVenomPlatformConfig,
  getVenomSubscription,
  listVenomPendingCheckoutSessions,
  listVenomSubscriptionsForSync,
  reconcileVenomServerSlots,
  setVenomPlatformOverride,
  updateVenomPlatformConfig,
  updateVenomSubscription,
  type VenomMembershipStatus,
  type VenomSubscription,
} from '../db/repositories/venom-saas.js';
import { VenomStripeClient, type VenomStripeSubscription } from './stripe-client.js';

export type VenomBillingSettings = {
  monthlyPriceCents: number;
  currency: string;
  trialDays: number;
  graceDays: number;
  publicBaseUrl: string;
  configuredProductId?: string | null;
  configuredPriceId?: string | null;
  pollIntervalMs: number;
};

function stableKey(parts: Array<string | number | null | undefined>): string {
  return createHash('sha256').update(parts.map((part) => String(part ?? '')).join('|')).digest('hex');
}

function stripeStatusToMembership(status: string, graceDays: number): VenomMembershipStatus {
  if (status === 'trialing') return 'trialing';
  if (status === 'active') return 'active';
  if (status === 'past_due') return graceDays > 0 ? 'grace' : 'suspended';
  if (status === 'canceled') return 'cancelled';
  if (['unpaid', 'incomplete', 'incomplete_expired', 'paused'].includes(status)) return 'suspended';
  return 'pending';
}

export class VenomBillingService {
  private timer: NodeJS.Timeout | null = null;
  private accessActivatedHandler: ((guildId: string) => Promise<unknown>) | null = null;

  constructor(
    private readonly client: VenomStripeClient,
    private readonly settings: VenomBillingSettings,
    private readonly log: Logger,
  ) {}

  setAccessActivatedHandler(handler: ((guildId: string) => Promise<unknown>) | null): void {
    this.accessActivatedHandler = handler;
  }

  async ensurePlatformCatalog(): Promise<ReturnType<typeof getVenomPlatformConfig>> {
    const account = await this.client.verifyAccount();
    let config = updateVenomPlatformConfig({
      stripeAccountId: account.accountId,
      stripeLivemode: account.livemode,
      monthlyPriceCents: this.settings.monthlyPriceCents,
      currency: this.settings.currency,
      trialDays: this.settings.trialDays,
      graceDays: this.settings.graceDays,
      verifiedAt: new Date().toISOString(),
      stripeProductId: this.settings.configuredProductId ?? undefined,
      stripePriceId: this.settings.configuredPriceId ?? undefined,
    });
    if (!config.stripeProductId) {
      const product = await this.client.createProduct();
      config = updateVenomPlatformConfig({ stripeProductId: product.id });
    }
    if (!config.stripePriceId) {
      const price = await this.client.createMonthlyPrice({
        productId: config.stripeProductId!,
        unitAmountCents: config.monthlyPriceCents,
        currency: config.currency,
      });
      config = updateVenomPlatformConfig({ stripePriceId: price.id });
    }
    if (!config.stripePortalConfigurationId) {
      const portal = await this.client.createPortalConfiguration();
      config = updateVenomPlatformConfig({ stripePortalConfigurationId: portal.id });
    }
    return config;
  }

  async createCheckout(input: {
    guildId: string;
    ownerId: string;
    ownerEmail?: string | null;
    quantity: number;
  }): Promise<{ url: string; reused: boolean; expiresAt: string | null }> {
    if (!this.settings.publicBaseUrl) throw new Error('VENOM_PUBLIC_BASE_URL is not configured.');
    if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 100) {
      throw new Error('Gameserver slot quantity must be between 1 and 100.');
    }
    let subscription = getVenomSubscription(input.guildId) ?? ensurePendingVenomSubscription(input.guildId);
    if (subscription.membershipStatus === 'internal') throw new Error('Internal tenants do not require billing.');
    if (subscription.stripeSubscriptionId && !['cancelled', 'pending'].includes(subscription.membershipStatus)) {
      throw new Error('This guild already has a subscription. Use add-slots instead.');
    }
    if (subscription.stripeCheckoutSessionId) {
      const existing = await this.client.retrieveCheckoutSession(subscription.stripeCheckoutSessionId).catch(() => null);
      if (existing?.status === 'open' && existing.url) return { url: existing.url, reused: true, expiresAt: existing.expiresAt ?? null };
      if (existing?.subscriptionId) {
        await this.syncSubscriptionById(input.guildId, existing.subscriptionId);
        throw new Error('Checkout is already complete. Use `/venom status`.');
      }
    }

    const catalog = await this.ensurePlatformCatalog();
    subscription = updateVenomSubscription(input.guildId, {
      desiredQuantity: input.quantity,
      customerEmail: input.ownerEmail ?? subscription.customerEmail,
      stripeCheckoutSessionId: null,
      stripeCheckoutUrl: null,
      lastError: null,
    });
    const session = await this.client.createSubscriptionCheckout({
      guildId: input.guildId,
      ownerId: input.ownerId,
      ownerEmail: input.ownerEmail,
      customerId: subscription.stripeCustomerId,
      priceId: catalog.stripePriceId!,
      quantity: input.quantity,
      trialDays: catalog.trialDays,
      successUrl: `${this.settings.publicBaseUrl.replace(/\/$/, '')}/venom/billing/success?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${this.settings.publicBaseUrl.replace(/\/$/, '')}/venom/billing/cancel`,
      idempotencyKey: `venom-checkout-${stableKey([input.guildId, input.quantity, subscription.updatedAt])}`,
    });
    updateVenomSubscription(input.guildId, {
      stripeCheckoutSessionId: session.id,
      stripeCheckoutUrl: session.url,
      stripeCustomerId: session.customerId ?? subscription.stripeCustomerId,
      stripeStatus: session.status,
    });
    return { url: session.url, reused: false, expiresAt: session.expiresAt ?? null };
  }

  async createPortal(guildId: string): Promise<string> {
    if (!this.settings.publicBaseUrl) throw new Error('VENOM_PUBLIC_BASE_URL is not configured.');
    const subscription = getVenomSubscription(guildId);
    if (!subscription?.stripeCustomerId) throw new Error('This guild does not have a Stripe customer yet.');
    const platform = getVenomPlatformConfig();
    const result = await this.client.createPortalSession(
      subscription.stripeCustomerId,
      `${this.settings.publicBaseUrl.replace(/\/$/, '')}/venom/billing/return`,
      platform.stripePortalConfigurationId,
    );
    return result.url;
  }

  async addSlots(guildId: string, amount: number): Promise<VenomSubscription> {
    const current = getVenomSubscription(guildId);
    if (!current?.stripeSubscriptionItemId || !current.stripeSubscriptionId) throw new Error('No active Stripe subscription.');
    if (!Number.isInteger(amount) || amount < 1 || amount > 100) throw new Error('Slot increase must be between 1 and 100.');
    const target = current.paidQuantity + amount;
    if (target > 100) throw new Error('A VenomBot subscription supports at most 100 gameserver slots.');
    await this.client.updateSubscriptionQuantity({
      itemId: current.stripeSubscriptionItemId,
      quantity: target,
      prorationBehavior: 'always_invoice',
      idempotencyKey: `venom-increase-${stableKey([guildId, current.paidQuantity, target, current.updatedAt])}`,
    });
    return this.syncSubscriptionById(guildId, current.stripeSubscriptionId);
  }

  scheduleSlotReduction(guildId: string, targetQuantity: number): VenomSubscription {
    const current = getVenomSubscription(guildId);
    if (!current?.stripeSubscriptionId || !current.currentPeriodEnd) throw new Error('No active Stripe subscription period.');
    if (!Number.isInteger(targetQuantity) || targetQuantity < 1 || targetQuantity > current.paidQuantity) {
      throw new Error(`New quantity must be between 1 and ${Math.max(1, current.paidQuantity)}.`);
    }
    if (targetQuantity === current.paidQuantity) {
      return updateVenomSubscription(guildId, {
        desiredQuantity: current.paidQuantity,
        pendingQuantityEffectiveAt: null,
        lastError: null,
      });
    }
    const activeServers = countActiveVenomServerSlots(guildId);
    if (targetQuantity < activeServers) {
      throw new Error(`Remove or disable ${activeServers - targetQuantity} gameserver${activeServers - targetQuantity === 1 ? '' : 's'} before scheduling this reduction.`);
    }
    return updateVenomSubscription(guildId, {
      desiredQuantity: targetQuantity,
      pendingQuantityEffectiveAt: current.currentPeriodEnd,
    });
  }

  async cancelAtPeriodEnd(guildId: string): Promise<VenomSubscription> {
    const current = getVenomSubscription(guildId);
    if (!current?.stripeSubscriptionId) throw new Error('No Stripe subscription is configured.');
    const stripe = await this.client.setCancelAtPeriodEnd(current.stripeSubscriptionId, true);
    return this.applyStripeSubscription(guildId, stripe);
  }

  async clearPlatformOverride(guildId: string, actorId: string): Promise<VenomSubscription> {
    const cleared = setVenomPlatformOverride({ guildId, status: null, actorId });
    if (!cleared.stripeSubscriptionId) {
      return updateVenomSubscription(guildId, { membershipStatus: 'pending' });
    }
    return this.syncSubscriptionById(guildId, cleared.stripeSubscriptionId);
  }

  async reconcileGuild(guildId: string): Promise<VenomSubscription> {
    const current = getVenomSubscription(guildId);
    if (!current) throw new Error('VenomBot tenant membership was not found.');
    if (current.membershipStatus === 'internal') return current;
    if (!current.stripeSubscriptionId) return current;
    return this.syncSubscriptionById(guildId, current.stripeSubscriptionId);
  }

  async syncSubscriptionById(guildId: string, subscriptionId: string): Promise<VenomSubscription> {
    const stripe = await this.client.retrieveSubscription(subscriptionId);
    if (stripe.metadata.guild_id && stripe.metadata.guild_id !== guildId) {
      throw new Error('Stripe subscription metadata does not match this guild.');
    }
    const updated = this.applyStripeSubscription(guildId, stripe);
    if (this.accessActivatedHandler && ['active', 'trialing', 'internal'].includes(updated.membershipStatus)) {
      try { await this.accessActivatedHandler(guildId); }
      catch (error) { this.log.warn({ err: error, guildId }, 'VenomBot post-billing onboarding recovery failed'); }
    }
    return updated;
  }

  async pollOnce(): Promise<{ checkout: number; subscriptions: number; failed: number }> {
    let checkout = 0;
    let subscriptions = 0;
    let failed = 0;
    for (const row of listVenomPendingCheckoutSessions(100)) {
      try {
        const session = await this.client.retrieveCheckoutSession(row.stripeCheckoutSessionId!);
        if (session.customerId && session.customerId !== row.stripeCustomerId) {
          await this.client.updateCustomerMetadata(session.customerId, row.guildId);
        }
        updateVenomSubscription(row.guildId, {
          stripeStatus: session.status,
          stripeCustomerId: session.customerId ?? row.stripeCustomerId,
          stripeCheckoutUrl: session.url || row.stripeCheckoutUrl,
          lastSyncedAt: new Date().toISOString(),
          lastError: null,
        });
        if (session.subscriptionId) await this.syncSubscriptionById(row.guildId, session.subscriptionId);
        checkout += 1;
      } catch (error) {
        failed += 1;
        updateVenomSubscription(row.guildId, { lastError: error instanceof Error ? error.message : String(error) });
      }
    }
    for (const row of listVenomSubscriptionsForSync(100)) {
      try {
        if (row.desiredQuantity != null && row.pendingQuantityEffectiveAt && Date.parse(row.pendingQuantityEffectiveAt) <= Date.now()
          && row.stripeSubscriptionItemId && row.desiredQuantity !== row.paidQuantity) {
          await this.client.updateSubscriptionQuantity({
            itemId: row.stripeSubscriptionItemId,
            quantity: row.desiredQuantity,
            prorationBehavior: 'none',
            idempotencyKey: `venom-decrease-${stableKey([row.guildId, row.desiredQuantity, row.pendingQuantityEffectiveAt])}`,
          });
        }
        await this.syncSubscriptionById(row.guildId, row.stripeSubscriptionId!);
        subscriptions += 1;
      } catch (error) {
        failed += 1;
        updateVenomSubscription(row.guildId, { lastError: error instanceof Error ? error.message : String(error) });
      }
    }
    return { checkout, subscriptions, failed };
  }

  async verifyAndHandleWebhook(rawBody: string, signatureHeader: string): Promise<
    { ok: true; result: 'processed' | 'ignored' | 'duplicate' } | { ok: false; reason: string }
  > {
    const verified = this.client.verifyWebhook(rawBody, signatureHeader);
    if (!verified.ok) return verified;
    return { ok: true, result: await this.handleWebhookEvent(verified.event) };
  }

  async handleWebhookEvent(event: any): Promise<'processed' | 'ignored' | 'duplicate'> {
    const eventId = String(event?.id ?? '');
    const eventType = String(event?.type ?? 'unknown');
    if (!eventId) throw new Error('Stripe event id is missing.');
    const object = event?.data?.object ?? {};
    const guildId = object?.metadata?.guild_id ? String(object.metadata.guild_id) : null;
    const first = beginVenomBillingEvent({
      stripeEventId: eventId,
      guildId,
      eventType,
      eventCreated: Number.isFinite(Number(event?.created)) ? Number(event.created) : null,
      livemode: event?.livemode === true,
      objectId: object?.id ? String(object.id) : null,
      payload: { objectType: String(object?.object ?? 'unknown') },
    });
    if (!first) return 'duplicate';
    try {
      const relevant = eventType.startsWith('customer.subscription.')
        || eventType.startsWith('invoice.')
        || eventType.startsWith('checkout.session.');
      if (!relevant) {
        completeVenomBillingEvent(eventId, 'ignored');
        return 'ignored';
      }
      const known = guildId ? getVenomSubscription(guildId)
        : findVenomSubscriptionByStripeId(String(object?.subscription ?? object?.customer ?? object?.id ?? ''));
      const subscriptionId = eventType.startsWith('customer.subscription.')
        ? String(object.id)
        : object?.subscription ? String(typeof object.subscription === 'object' ? object.subscription.id : object.subscription)
          : known?.stripeSubscriptionId ?? null;
      if (!known || !subscriptionId) {
        completeVenomBillingEvent(eventId, 'ignored');
        return 'ignored';
      }
      await this.syncSubscriptionById(known.guildId, subscriptionId);
      completeVenomBillingEvent(eventId, 'processed');
      return 'processed';
    } catch (error) {
      completeVenomBillingEvent(eventId, 'failed', error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  start(): void {
    if (this.timer) return;
    const tick = () => this.pollOnce().then((report) => {
      if (report.failed) this.log.warn(report, 'VenomBot billing poll completed with failures');
      else this.log.debug(report, 'VenomBot billing poll completed');
    }).catch((error) => this.log.warn({ err: error }, 'VenomBot billing poll failed'));
    this.timer = setInterval(tick, this.settings.pollIntervalMs);
    this.timer.unref?.();
    void tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private applyStripeSubscription(guildId: string, stripe: VenomStripeSubscription): VenomSubscription {
    const current = getVenomSubscription(guildId) ?? ensurePendingVenomSubscription(guildId);
    const platform = getVenomPlatformConfig();
    const integrityError =
      stripe.itemCount !== 1 ? `Expected exactly one Stripe subscription item; received ${stripe.itemCount}.`
        : stripe.priceId !== platform.stripePriceId ? 'Stripe subscription Price does not match the VenomBot platform Price.'
          : stripe.priceCurrency !== platform.currency ? 'Stripe subscription currency does not match the VenomBot platform currency.'
            : stripe.priceUnitAmount !== platform.monthlyPriceCents ? 'Stripe subscription unit amount does not match VenomBot pricing.'
              : stripe.priceInterval !== 'month' ? 'Stripe subscription interval is not monthly.'
                : !Number.isInteger(stripe.quantity) || stripe.quantity < 1 || stripe.quantity > 100 ? 'Stripe subscription quantity is outside the supported 1-100 range.'
                  : stripe.metadata.guild_id !== guildId ? 'Stripe subscription guild metadata does not match the tenant.'
                    : platform.stripeLivemode != null && stripe.livemode !== platform.stripeLivemode ? 'Stripe subscription livemode does not match the configured account.'
                      : null;
    if (integrityError) {
      updateVenomSubscription(guildId, {
        membershipStatus: 'suspended',
        lastSyncedAt: new Date().toISOString(),
        lastError: integrityError,
      });
      reconcileVenomServerSlots(guildId, current.paidQuantity, 'suspended');
      throw new Error(integrityError);
    }
    const stripeMembershipStatus = stripeStatusToMembership(stripe.status, this.settings.graceDays);
    const membershipStatus = current.platformOverrideStatus ?? stripeMembershipStatus;
    const graceEndsAt = membershipStatus === 'grace'
      ? current.graceEndsAt ?? new Date(Date.now() + this.settings.graceDays * 86_400_000).toISOString()
      : null;
    const desiredApplied = current.desiredQuantity === stripe.quantity;
    const updated = updateVenomSubscription(guildId, {
      membershipStatus,
      paidQuantity: stripe.quantity,
      desiredQuantity: desiredApplied ? null : current.desiredQuantity,
      pendingQuantityEffectiveAt: desiredApplied ? null : current.pendingQuantityEffectiveAt,
      stripeCustomerId: stripe.customerId,
      stripeSubscriptionId: stripe.id,
      stripeSubscriptionItemId: stripe.itemId,
      stripePriceId: stripe.priceId,
      stripeStatus: stripe.status,
      currentPeriodStart: stripe.currentPeriodStart,
      currentPeriodEnd: stripe.currentPeriodEnd,
      trialEndsAt: stripe.trialEnd,
      graceEndsAt,
      cancelAtPeriodEnd: stripe.cancelAtPeriodEnd,
      cancelledAt: stripe.cancelledAt,
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });
    reconcileVenomServerSlots(guildId, stripe.quantity, membershipStatus);
    return updated;
  }
}

import type { Logger } from 'pino';
import { getLogger } from '../logger.js';
import { loadEnv } from '../env.js';
import {
  StripeConnectClient,
  type ConnectAccountSnapshot,
} from './connect-client.js';
import {
  findConnectAccountByStripeId,
  getConnectAccount,
  saveOnboardingLink,
  upsertConnectAccount,
  disconnectConnectAccount,
  reconnectConnectAccount,
  recordConnectEvent,
  markConnectEventProcessed,
} from '../db/repositories/venom-connect.js';
import { loadVenomStripeSecrets } from './stripe-secrets.js';
import { buildCommercePortalUrl } from './commerce-link.js';

export type ConnectServiceOptions = {
  logger?: Logger;
  webhookSecret?: string | null;
  platformApiKey?: string | null;
  commerceLinkSecret?: string | null;
  enabled?: boolean;
};

export class ConnectService {
  private log: Logger;
  private enabled: boolean;
  private client: StripeConnectClient | null;
  private webhookSecret: string | null;
  private commerceLinkSecret: string | null;

  constructor(opts: ConnectServiceOptions = {}) {
    this.log = opts.logger ?? getLogger().child({ component: 'connect-service' });
    const env = loadEnv();
    this.enabled = opts.enabled ?? env.VENOM_AGENT_COMMERCE_USE_CONNECT;
    this.commerceLinkSecret = (opts.commerceLinkSecret ?? env.VENOM_COMMERCE_LINK_SECRET ?? null) || null;
    let platformKey = opts.platformApiKey ?? null;
    this.webhookSecret = opts.webhookSecret ?? null;
    if (this.enabled && opts.platformApiKey === undefined) {
      try {
        const credentials = loadVenomStripeSecrets({
          secretFile: env.VENOM_STRIPE_SECRET_FILE,
          webhookSecretFile: env.VENOM_STRIPE_CONNECT_WEBHOOK_SECRET_FILE,
        });
        platformKey = credentials.secretKey;
        if (opts.webhookSecret === undefined) this.webhookSecret = credentials.webhookSecret;
      } catch (error) {
        this.log.warn({ err: error instanceof Error ? error.message : String(error) }, 'Stripe Connect credentials unavailable');
      }
    }
    this.client = platformKey ? new StripeConnectClient({
      platformApiKey: platformKey,
      webhookSecret: this.webhookSecret,
      logger: this.log.child({ component: 'stripe-connect' }),
    }) : null;

  }

  isEnabled(): boolean { return this.enabled; }

  hasClient(): boolean { return this.client != null; }

  getClient(): StripeConnectClient {
    if (!this.client) throw new Error('Stripe Connect platform key missing');
    return this.client;
  }

  /**
   * Return the connected account that should serve commerce for this guild,
   * or null when the guild has no ready Connect account. The decision is
   * deterministic — caller picks the flow based on the response.
   */
  async resolveReadyAccount(guildId: string): Promise<ConnectAccountSnapshot | null> {
    const local = getConnectAccount(guildId);
    if (!local) return null;
    if (local.onboardingState !== 'complete' || local.disconnectedAt) return null;
    if (!local.chargesEnabled || !local.payoutsEnabled || !local.detailsSubmitted) return null;
    return {
      stripeAccountId: local.stripeAccountId,
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: local.detailsSubmitted,
      requirementsDisabledReason: local.requirementsDisabledReason,
      defaultCurrency: local.defaultCurrency,
      country: local.country,
      email: local.email,
      payoutsScheduleInterval: local.payoutsScheduleInterval,
      onboardingState: local.onboardingState,
      applicationFeeBps: local.applicationFeeBps,
    };
  }

  /**
   * Begin onboarding for a guild. Creates or reuses the connected account,
   * requests a fresh `account_onboarding` link, persists its expiry, and
   * returns the URL the operator should open in a private browser.
   */
  async startOnboarding(guildId: string, email: string, country = 'US', returnBaseUrl: string, operatorInitiated = false): Promise<{ url: string; expiresAt: number; stripeAccountId: string }> {
    if (!this.enabled) throw new Error('Connect is disabled in this environment');
    if (!this.commerceLinkSecret) throw new Error('VENOM_COMMERCE_LINK_SECRET is not configured');
    const client = this.getClient();
    let account = getConnectAccount(guildId);
    const wasDisconnected = Boolean(account?.disconnectedAt);
    if (wasDisconnected && !operatorInitiated) throw new Error('connect_account_disconnected');
    if (!account) {
      const created = await client.createConnectedAccount({ country, email, idempotencyKey: `connect-account:${guildId}` });
      upsertConnectAccount({
        guildId,
        stripeAccountId: created.id,
        onboardingState: 'pending',
        defaultCurrency: 'usd',
        country,
        email,
        applicationFeeBps: 1000,
      });
      account = getConnectAccount(guildId);
    }
    if (!account) throw new Error('failed to allocate Connect account');
    const link = await client.createAccountLink(
      account.stripeAccountId,
      buildCommercePortalUrl(returnBaseUrl, 'refresh', guildId, this.commerceLinkSecret),
      buildCommercePortalUrl(returnBaseUrl, 'return', guildId, this.commerceLinkSecret),
    );
    const expiresAt = new Date(link.expiresAt * 1000).toISOString();
    saveOnboardingLink({ guildId, stripeAccountId: account.stripeAccountId, url: '', expiresAt });
    if (wasDisconnected) reconnectConnectAccount(guildId);
    return { url: link.url, expiresAt: link.expiresAt, stripeAccountId: account.stripeAccountId };
  }

  /**
   * Pull the latest account snapshot from Stripe and persist it. Called
   * from /stripe/connect webhook handlers AND from operator-driven
   * "refresh status" buttons.
   */
  async refreshAccount(stripeAccountId: string): Promise<ConnectAccountSnapshot | null> {
    if (!this.enabled) return null;
    const client = this.getClient();
    try {
      const snapshot = client['isConfigured']() ? await this.fetchAndUpsert(stripeAccountId) : null;
      return snapshot;
    } catch (e) {
      this.log.warn({ err: e instanceof Error ? e.message : String(e), stripeAccountId }, 'connect refresh failed');
      return null;
    }
  }

  private async fetchAndUpsert(stripeAccountId: string): Promise<ConnectAccountSnapshot | null> {
    const client = this.getClient();
    const local = findConnectAccountByStripeId(stripeAccountId);
    if (!local) {
      this.log.warn({ stripeAccountId }, 'webhook referenced unknown Connect account');
      return null;
    }
    const fetched = await client.fetchAccount(stripeAccountId);
    const snapshot = { ...fetched, applicationFeeBps: local.applicationFeeBps };
    upsertConnectAccount({
      guildId: local.guildId,
      stripeAccountId,
      onboardingState: snapshot.onboardingState,
      chargesEnabled: snapshot.chargesEnabled,
      payoutsEnabled: snapshot.payoutsEnabled,
      detailsSubmitted: snapshot.detailsSubmitted,
      requirementsDisabledReason: snapshot.requirementsDisabledReason,
      defaultCurrency: snapshot.defaultCurrency,
      country: snapshot.country,
      email: snapshot.email,
      payoutsScheduleInterval: snapshot.payoutsScheduleInterval,
      applicationFeeBps: local.applicationFeeBps,
    });
    return snapshot;
  }

  /**
   * Mark a Stripe account as disconnected. Stored record is retained so
   * historical charge and payout references can still be reconciled
   * without breaking membership billing or audit trails.
   */
  disconnect(guildId: string, reason: string): void {
    disconnectConnectAccount(guildId, reason);
  }

  /**
   * Idempotently persist a webhook event and dispatch the matching state
   * mutation. Returns whether the event was newly stored.
   */
  ingestEvent(input: {
    eventId: string;
    stripeAccountId: string | null;
    eventType: string;
    livemode: boolean;
    payloadHash: string;
    payloadJson: string;
  }): { inserted: boolean; inFlight: boolean } {
    return recordConnectEvent(input);
  }

  markProcessed(eventId: string, error: string | null = null): void {
    markConnectEventProcessed(eventId, error);
  }

  getWebhookSecret(): string | null { return this.webhookSecret; }
}

let cached: ConnectService | null = null;
export function getConnectService(): ConnectService {
  if (!cached) cached = new ConnectService();
  return cached;
}
export function __resetConnectServiceForTests(): void { cached = null; }

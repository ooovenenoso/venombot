import { createHash, randomBytes } from 'node:crypto';
import type { Client } from 'discord.js';
import { ensureBridgeLayout } from '../discord/auto-config.js';
import { upsertEncryptedServerWithVenomSlot } from '../db/repositories/servers.js';
import { getDatabase } from '../db/connection.js';
import {
  activateVenomEndpointClaim,
  claimVenomEndpoint,
  createVenomOnboardingSession,
  expireVenomOnboardingSessions,
  extendVenomEndpointClaim,
  getActiveVenomOnboardingSession,
  getVenomOnboardingSession,
  listRecoverableVenomOnboardingSessions,
  updateVenomOnboardingSession,
  type VenomOnboardingSession,
} from '../db/repositories/venom-onboarding.js';
import {
  countActiveVenomServerSlots,
  ensurePendingVenomSubscription,
  getVenomPlatformConfig,
  getVenomSubscription,
  upsertVenomTenantOwner,
} from '../db/repositories/venom-saas.js';
import type { VenomBillingService } from './billing-service.js';
import { loadPrivateKeyFile, signOnboardingToken, VenomSecretBox, verifyOnboardingToken } from './crypto.js';
import { verifyTemporaryRcon } from './onboarding-rcon.js';
import { rce } from '../rce/bridge.js';
import { watcher } from '../rce/reconnect.js';

export type VenomServerDraft = {
  id: string;
  label: string;
  host: string;
  port: number;
  password: string;
};

type OnboardingPayload = {
  server: VenomServerDraft;
  resolvedAddress: string;
};

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class VenomOnboardingService {
  private readonly signingKey: Buffer;
  private readonly payloadBox: VenomSecretBox;
  private readonly rconBox: VenomSecretBox;

  constructor(private readonly options: {
    billing: VenomBillingService;
    client: Client;
    signingKeyFile: string;
    encryptionKeyFile: string;
    rconMasterKeyFile: string;
    ttlMinutes: number;
    rconVerifyTimeoutMs: number;
    rconVerifier?: typeof verifyTemporaryRcon;
  }) {
    this.signingKey = loadPrivateKeyFile(options.signingKeyFile, 'VenomBot onboarding signing key');
    this.payloadBox = new VenomSecretBox(loadPrivateKeyFile(options.encryptionKeyFile, 'VenomBot onboarding encryption key'));
    this.rconBox = new VenomSecretBox(loadPrivateKeyFile(options.rconMasterKeyFile, 'VenomBot RCON master key'));
  }

  createOrResume(input: { guildId: string; discordUserId: string; requestedQuantity: number }): {
    session: VenomOnboardingSession; token: string; resumed: boolean;
  } {
    expireVenomOnboardingSessions();
    if (!Number.isInteger(input.requestedQuantity) || input.requestedQuantity < 1 || input.requestedQuantity > 100) {
      throw new Error('Onboarding slot quantity must be between 1 and 100.');
    }
    ensurePendingVenomSubscription(input.guildId);
    upsertVenomTenantOwner(input.guildId, input.discordUserId, 'billing_owner');
    const existing = getActiveVenomOnboardingSession(input.guildId);
    if (existing) {
      if (existing.discordUserId !== input.discordUserId) {
        throw new Error('Another authorized user already has an active onboarding session for this guild.');
      }
      const token = signOnboardingToken(existing.id, Date.parse(existing.expiresAt), this.signingKey);
      const session = updateVenomOnboardingSession(existing.id, { signedTokenHash: tokenHash(token) });
      return { session, token, resumed: true };
    }
    const id = randomBytes(16).toString('base64url');
    const expiresAtMs = Date.now() + this.options.ttlMinutes * 60_000;
    const token = signOnboardingToken(id, expiresAtMs, this.signingKey);
    const platform = getVenomPlatformConfig();
    const session = createVenomOnboardingSession({
      id, guildId: input.guildId, discordUserId: input.discordUserId,
      requestedQuantity: input.requestedQuantity, selectedPriceId: platform.stripePriceId,
      signedTokenHash: tokenHash(token), expiresAt: new Date(expiresAtMs).toISOString(),
    });
    return { session, token, resumed: false };
  }

  verifyToken(token: string, guildId: string, discordUserId: string): VenomOnboardingSession | null {
    const verified = verifyOnboardingToken(token, this.signingKey);
    if (!verified) return null;
    const session = getVenomOnboardingSession(verified.sessionId);
    if (!session || session.guildId !== guildId || session.discordUserId !== discordUserId) return null;
    if (session.signedTokenHash !== tokenHash(token) || Date.parse(session.expiresAt) <= Date.now()) return null;
    return session;
  }

  async verifyServerDraft(input: {
    sessionId: string; guildId: string; discordUserId: string; draft: VenomServerDraft;
  }): Promise<VenomOnboardingSession> {
    const session = this.requireOwnedSession(input.sessionId, input.guildId, input.discordUserId);
    if (!['guild_selected', 'server_verified'].includes(session.state)) {
      throw new Error(`Onboarding cannot verify RCON while in state ${session.state}.`);
    }
    const verified = await (this.options.rconVerifier ?? verifyTemporaryRcon)({
      sessionId: session.id, host: input.draft.host, port: input.draft.port,
      password: input.draft.password, timeoutMs: this.options.rconVerifyTimeoutMs,
    });
    claimVenomEndpoint({
      fingerprint: verified.fingerprint, guildId: session.guildId, onboardingSessionId: session.id,
      normalizedHost: verified.normalizedHost, port: input.draft.port, verifiedBy: input.discordUserId,
      identity: verified.identity, expiresAt: session.expiresAt,
    });
    const payload: OnboardingPayload = {
      server: { ...input.draft, host: verified.resolvedAddress }, resolvedAddress: verified.resolvedAddress,
    };
    const encryptedPayload = this.payloadBox.encrypt(JSON.stringify(payload), `venom:onboarding:${session.id}`);
    return updateVenomOnboardingSession(session.id, {
      state: 'server_verified', serverId: input.draft.id, endpointFingerprint: verified.fingerprint,
      verifiedHost: verified.normalizedHost, verifiedPort: input.draft.port,
      serverIdentity: verified.identity, encryptedPayload, failureCode: null,
    }, ['guild_selected', 'server_verified']);
  }

  async continueAfterVerification(input: { sessionId: string; guildId: string; discordUserId: string }): Promise<
    | { mode: 'checkout'; url: string; reused: boolean }
    | { mode: 'provisioned' }
    | { mode: 'upgrade_pending' }
  > {
    const session = this.requireOwnedSession(input.sessionId, input.guildId, input.discordUserId);
    if (session.state !== 'server_verified') throw new Error('RCON must be verified before continuing onboarding.');
    const subscription = getVenomSubscription(session.guildId) ?? ensurePendingVenomSubscription(session.guildId);
    const activeMembership = ['active', 'trialing', 'internal'].includes(subscription.membershipStatus);
    if (!activeMembership || !subscription.stripeSubscriptionId && subscription.membershipStatus !== 'internal') {
      const checkout = await this.startCheckout(input);
      return { mode: 'checkout', url: checkout.url, reused: checkout.reused };
    }
    const activeSlots = countActiveVenomServerSlots(session.guildId);
    const hasCapacity = subscription.membershipStatus === 'internal' || subscription.unlimitedSlots || activeSlots < subscription.paidQuantity;
    if (hasCapacity) {
      extendVenomEndpointClaim(session.id, null);
      updateVenomOnboardingSession(session.id, { state: 'paid', failureCode: null }, ['server_verified']);
      await this.provision(session.id);
      return { mode: 'provisioned' };
    }
    const expiresAt = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
    extendVenomEndpointClaim(session.id, expiresAt);
    updateVenomOnboardingSession(session.id, { state: 'checkout_pending', expiresAt, failureCode: null }, ['server_verified']);
    await this.options.billing.addSlots(session.guildId, 1);
    const latest = getVenomOnboardingSession(session.id);
    return { mode: latest?.state === 'completed' ? 'provisioned' : 'upgrade_pending' };
  }

  async startCheckout(input: { sessionId: string; guildId: string; discordUserId: string }): Promise<{
    session: VenomOnboardingSession; url: string; reused: boolean;
  }> {
    const session = this.requireOwnedSession(input.sessionId, input.guildId, input.discordUserId);
    if (session.state !== 'server_verified' && session.state !== 'checkout_pending') {
      throw new Error('RCON must be verified before Stripe Checkout.');
    }
    const checkout = await this.options.billing.createCheckout({
      guildId: session.guildId, ownerId: session.discordUserId, quantity: session.requestedQuantity,
    });
    const subscription = getVenomSubscription(session.guildId);
    const checkoutExpiryMs = checkout.expiresAt ? Date.parse(checkout.expiresAt) : Number.NaN;
    const expiresAt = new Date(Number.isFinite(checkoutExpiryMs) && checkoutExpiryMs > Date.now()
      ? checkoutExpiryMs
      : Date.now() + 24 * 60 * 60_000).toISOString();
    extendVenomEndpointClaim(session.id, expiresAt);
    const updated = updateVenomOnboardingSession(session.id, {
      state: 'checkout_pending', stripeCheckoutSessionId: subscription?.stripeCheckoutSessionId ?? null,
      expiresAt, failureCode: null,
    }, ['server_verified', 'checkout_pending']);
    return { session: updated, ...checkout };
  }

  async handleMembershipActivated(guildId: string): Promise<number> {
    const subscription = getVenomSubscription(guildId);
    if (!subscription || !['active', 'trialing', 'internal'].includes(subscription.membershipStatus)) return 0;
    const sessions = listRecoverableVenomOnboardingSessions(100).filter((session) => session.guildId === guildId);
    let completed = 0;
    for (const session of sessions) {
      if (session.state === 'checkout_pending') {
        extendVenomEndpointClaim(session.id, null);
        updateVenomOnboardingSession(session.id, { state: 'paid' }, ['checkout_pending']);
      }
      if (await this.provision(session.id)) completed += 1;
    }
    return completed;
  }

  async recover(): Promise<{ expired: number; completed: number; failed: number }> {
    const expired = expireVenomOnboardingSessions();
    let completed = 0;
    let failed = 0;
    for (const session of listRecoverableVenomOnboardingSessions(100)) {
      try {
        const subscription = getVenomSubscription(session.guildId);
        if (!subscription || !['active', 'trialing', 'internal'].includes(subscription.membershipStatus)) continue;
        if (session.state === 'checkout_pending') {
          extendVenomEndpointClaim(session.id, null);
          updateVenomOnboardingSession(session.id, { state: 'paid' }, ['checkout_pending']);
        }
        if (await this.provision(session.id)) completed += 1;
      } catch {
        failed += 1;
      }
    }
    return { expired, completed, failed };
  }

  private requireOwnedSession(sessionId: string, guildId: string, discordUserId: string): VenomOnboardingSession {
    expireVenomOnboardingSessions();
    const session = getVenomOnboardingSession(sessionId);
    if (!session || session.guildId !== guildId || session.discordUserId !== discordUserId) {
      throw new Error('Onboarding session does not belong to this guild and user.');
    }
    if (['expired', 'cancelled', 'failed', 'completed'].includes(session.state)) {
      throw new Error(`Onboarding session is ${session.state}.`);
    }
    return session;
  }

  private async provision(sessionId: string): Promise<boolean> {
    let session = getVenomOnboardingSession(sessionId);
    if (!session || !['paid', 'provisioning'].includes(session.state)) return false;
    const encryptedPayload = session.encryptedPayload;
    if (!encryptedPayload || !session.serverId) throw new Error('Verified onboarding server payload is missing.');
    session = updateVenomOnboardingSession(session.id, { state: 'provisioning', failureCode: null }, ['paid', 'provisioning']);
    const payload = JSON.parse(this.payloadBox.decrypt(encryptedPayload, `venom:onboarding:${session.id}`)) as OnboardingPayload;
    const guild = this.options.client.guilds.cache.get(session.guildId) ?? await this.options.client.guilds.fetch(session.guildId);
    await ensureBridgeLayout(guild);
    getDatabase().transaction(() => {
      activateVenomEndpointClaim(session.id, payload.server.id);
      upsertEncryptedServerWithVenomSlot(session.guildId, payload.server, true, this.rconBox);
    })();
    watcher.forgetServer(session.guildId, payload.server.id);
    const identifier = `${session.guildId}:${payload.server.id}`;
    const alreadyConnected = (rce.getManager()?.getServers?.() ?? []).some((server: any) => server.identifier === identifier);
    const connected = alreadyConnected || await rce.connect(session.guildId, payload.server.id, {
      host: payload.server.host, port: payload.server.port, password: payload.server.password,
    });
    if (!connected) {
      updateVenomOnboardingSession(session.id, { failureCode: 'rcon_reconnect_failed' }, ['provisioning']);
      throw new Error('Provisioned server could not reconnect to RCON.');
    }
    upsertVenomTenantOwner(session.guildId, session.discordUserId, 'billing_owner');
    updateVenomOnboardingSession(session.id, {
      state: 'completed', completedAt: new Date().toISOString(), encryptedPayload: null, failureCode: null,
    }, ['provisioning']);
    return true;
  }
}

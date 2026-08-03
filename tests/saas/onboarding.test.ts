import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ensureBridgeLayoutMock = vi.fn().mockResolvedValue({});
vi.mock('~/discord/auto-config.js', () => ({ ensureBridgeLayout: (...args: unknown[]) => ensureBridgeLayoutMock(...args) }));
const rceConnectMock = vi.fn().mockResolvedValue(true);
vi.mock('~/rce/bridge.js', () => ({
  rce: { connect: (...args: unknown[]) => rceConnectMock(...args), getManager: () => null },
}));
vi.mock('~/rce/reconnect.js', () => ({ watcher: { forgetServer: vi.fn() } }));

import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  expireVenomOnboardingSessions,
  getVenomOnboardingSession,
  VenomEndpointClaimConflictError,
} from '~/db/repositories/venom-onboarding.js';
import {
  ensurePendingVenomSubscription,
  getVenomSubscription,
  updateVenomPlatformConfig,
  updateVenomSubscription,
} from '~/db/repositories/venom-saas.js';
import { ENCRYPTED_PASSWORD_MARKER } from '~/saas/secret-store.js';
import { deleteServer } from '~/db/repositories/servers.js';
import { VenomOnboardingService } from '~/saas/onboarding.js';

const DB = '/tmp/venom-onboarding-test.sqlite';
const KEY_FILES = [
  '/tmp/venom-onboarding-signing.key',
  '/tmp/venom-onboarding-encryption.key',
  '/tmp/venom-rcon-master.key',
];
const G1 = '1064913986224664627';
const G2 = '1064913986224664628';
const U1 = '907231041167716352';

function writeKeys(): void {
  KEY_FILES.forEach((path, index) => {
    writeFileSync(path, Buffer.alloc(32, index + 1).toString('base64url'), { mode: 0o600 });
    chmodSync(path, 0o600);
  });
}

function seedGuild(guildId: string): void {
  getDatabase().prepare('INSERT INTO tenants(guild_id,display_name) VALUES(?,?)').run(guildId, `Guild ${guildId}`);
  ensurePendingVenomSubscription(guildId);
}

function makeService(fingerprint = 'f'.repeat(64)): { service: VenomOnboardingService; billing: any } {
  const billing = {
    createCheckout: vi.fn().mockImplementation(async ({ guildId }: { guildId: string }) => {
      updateVenomSubscription(guildId, {
        stripeCheckoutSessionId: `cs_${guildId}`,
        stripeCheckoutUrl: 'https://checkout.stripe.test/session',
      });
      return { url: 'https://checkout.stripe.test/session', reused: false };
    }),
    addSlots: vi.fn().mockImplementation(async (guildId: string) => getVenomSubscription(guildId)),
  };
  const guild = { id: G1 } as any;
  const client = { guilds: { cache: new Map([[G1, guild], [G2, { id: G2 }]]), fetch: vi.fn() } } as any;
  const service = new VenomOnboardingService({
    billing: billing as any, client,
    signingKeyFile: KEY_FILES[0], encryptionKeyFile: KEY_FILES[1], rconMasterKeyFile: KEY_FILES[2],
    ttlMinutes: 30, rconVerifyTimeoutMs: 5_000,
    rconVerifier: vi.fn().mockResolvedValue({
      fingerprint, normalizedHost: '203.0.113.10.example.test', resolvedAddress: '67.224.128.111',
      identity: { Hostname: 'Verified Rust Server', Players: 3, MaxPlayers: 100 },
    }),
  });
  return { service, billing };
}

beforeEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${DB}${suffix}`)) unlinkSync(`${DB}${suffix}`);
  writeKeys();
  runMigrations(initDatabase(DB));
  seedGuild(G1); seedGuild(G2);
  updateVenomPlatformConfig({ stripePriceId: 'price_venom', monthlyPriceCents: 1500, currency: 'usd', trialDays: 7, graceDays: 0 });
  ensureBridgeLayoutMock.mockClear();
  rceConnectMock.mockClear();
});

afterEach(() => {
  closeDatabase();
  for (const path of KEY_FILES) if (existsSync(path)) unlinkSync(path);
});

const draft = { id: 'prod', label: 'Production', host: 'rust.example.test', port: 28016, password: 'never-store-plaintext' };

describe('secure VenomBot onboarding', () => {
  it('issues an expiring token bound to the immutable guild and user', () => {
    const { service } = makeService();
    const created = service.createOrResume({ guildId: G1, discordUserId: U1, requestedQuantity: 2 });
    expect(service.verifyToken(created.token, G1, U1)?.id).toBe(created.session.id);
    expect(service.verifyToken(`${created.token}x`, G1, U1)).toBeNull();
    expect(service.verifyToken(created.token, G2, U1)).toBeNull();
    expect(service.verifyToken(created.token, G1, '907231041167716353')).toBeNull();
  });

  it('encrypts the verified RCON draft and refuses checkout before verification', async () => {
    const { service } = makeService();
    const created = service.createOrResume({ guildId: G1, discordUserId: U1, requestedQuantity: 1 });
    await expect(service.startCheckout({ sessionId: created.session.id, guildId: G1, discordUserId: U1 }))
      .rejects.toThrow(/RCON must be verified/);
    const verified = await service.verifyServerDraft({ sessionId: created.session.id, guildId: G1, discordUserId: U1, draft });
    expect(verified.state).toBe('server_verified');
    expect(verified.encryptedPayload).not.toContain(draft.password);
    await expect(service.verifyServerDraft({ sessionId: created.session.id, guildId: G1, discordUserId: '907231041167716353', draft })) // gitleaks:allow -- synthetic test snowflake
      .rejects.toThrow(/does not belong/);
  });

  it('uses existing capacity for a verified additional server and requests an upgrade only when full', async () => {
    updateVenomSubscription(G1, {
      membershipStatus: 'active', paidQuantity: 1, stripeStatus: 'active',
      stripeSubscriptionId: 'sub_existing', stripeSubscriptionItemId: 'si_existing',
    });
    const first = makeService('b'.repeat(64));
    const firstSession = first.service.createOrResume({ guildId: G1, discordUserId: U1, requestedQuantity: 2 });
    await first.service.verifyServerDraft({ sessionId: firstSession.session.id, guildId: G1, discordUserId: U1, draft });
    await expect(first.service.continueAfterVerification({ sessionId: firstSession.session.id, guildId: G1, discordUserId: U1 }))
      .resolves.toEqual({ mode: 'provisioned' });
    expect(first.billing.addSlots).not.toHaveBeenCalled();

    const second = makeService('c'.repeat(64));
    const secondDraft = { ...draft, id: 'staging', label: 'Staging', port: 28017 };
    const secondSession = second.service.createOrResume({ guildId: G1, discordUserId: U1, requestedQuantity: 2 });
    await second.service.verifyServerDraft({ sessionId: secondSession.session.id, guildId: G1, discordUserId: U1, draft: secondDraft });
    await expect(second.service.continueAfterVerification({ sessionId: secondSession.session.id, guildId: G1, discordUserId: U1 }))
      .resolves.toEqual({ mode: 'upgrade_pending' });
    expect(second.billing.addSlots).toHaveBeenCalledWith(G1, 1);
    expect(getVenomOnboardingSession(secondSession.session.id)?.state).toBe('checkout_pending');
  });

  it('enforces a globally exclusive endpoint claim and releases it on expiry', async () => {
    const fingerprint = 'a'.repeat(64);
    const first = makeService(fingerprint).service;
    const s1 = first.createOrResume({ guildId: G1, discordUserId: U1, requestedQuantity: 1 });
    await first.verifyServerDraft({ sessionId: s1.session.id, guildId: G1, discordUserId: U1, draft });
    const second = makeService(fingerprint).service;
    const s2 = second.createOrResume({ guildId: G2, discordUserId: U1, requestedQuantity: 1 });
    await expect(second.verifyServerDraft({ sessionId: s2.session.id, guildId: G2, discordUserId: U1, draft }))
      .rejects.toBeInstanceOf(VenomEndpointClaimConflictError);
    getDatabase().prepare("UPDATE venom_onboarding_sessions SET expires_at=datetime('now','-1 minute') WHERE id=?").run(s1.session.id);
    expect(expireVenomOnboardingSessions()).toBe(1);
    await expect(second.verifyServerDraft({ sessionId: s2.session.id, guildId: G2, discordUserId: U1, draft })).resolves.toBeTruthy();
  });

  it('provisions only after authoritative membership activation and stores final RCON encrypted', async () => {
    const { service, billing } = makeService();
    const created = service.createOrResume({ guildId: G1, discordUserId: U1, requestedQuantity: 1 });
    await service.verifyServerDraft({ sessionId: created.session.id, guildId: G1, discordUserId: U1, draft });
    await service.startCheckout({ sessionId: created.session.id, guildId: G1, discordUserId: U1 });
    const pendingSession = getVenomOnboardingSession(created.session.id)!;
    expect(Date.parse(pendingSession.expiresAt)).toBeGreaterThan(Date.now() + 23 * 60 * 60_000);
    const claimExpiry = getDatabase().prepare('SELECT expires_at FROM venom_endpoint_claims WHERE onboarding_session_id=?').get(created.session.id) as { expires_at: string };
    expect(claimExpiry.expires_at).toBe(pendingSession.expiresAt);
    expect(billing.createCheckout).toHaveBeenCalledTimes(1);
    expect(getDatabase().prepare('SELECT 1 FROM servers WHERE guild_id=?').get(G1)).toBeUndefined();

    updateVenomSubscription(G1, { membershipStatus: 'trialing', paidQuantity: 1, stripeStatus: 'trialing' });
    ensureBridgeLayoutMock.mockRejectedValueOnce(new Error('bot temporarily removed'));
    await expect(service.handleMembershipActivated(G1)).rejects.toThrow(/temporarily removed/);
    expect(getVenomOnboardingSession(created.session.id)?.state).toBe('provisioning');
    getDatabase().prepare("UPDATE venom_onboarding_sessions SET expires_at=datetime('now','-1 day') WHERE id=?").run(created.session.id);
    expect(expireVenomOnboardingSessions()).toBe(0);
    expect(getDatabase().prepare('SELECT expires_at FROM venom_endpoint_claims WHERE onboarding_session_id=?').get(created.session.id)).toEqual({ expires_at: null });
    await expect(service.recover()).resolves.toMatchObject({ completed: 1, failed: 0 });
    const server = getDatabase().prepare('SELECT password FROM servers WHERE guild_id=? AND id=?').get(G1, 'prod') as { password: string };
    expect(server.password).toBe(ENCRYPTED_PASSWORD_MARKER);
    const secret = getDatabase().prepare("SELECT ciphertext,nonce,auth_tag,active FROM venom_secret_versions WHERE guild_id=? AND server_id=? AND kind='rcon_password'").get(G1, 'prod') as any;
    expect(JSON.stringify(secret)).not.toContain(draft.password);
    expect(secret.active).toBe(1);
    expect(getVenomOnboardingSession(created.session.id)?.state).toBe('completed');
    expect(getDatabase().prepare('SELECT status FROM venom_endpoint_claims WHERE onboarding_session_id=?').get(created.session.id)).toEqual({ status: 'active' });
    expect(ensureBridgeLayoutMock).toHaveBeenCalledTimes(2);
    expect(rceConnectMock).toHaveBeenCalledWith(G1, 'prod', expect.objectContaining({ password: draft.password }));
    expect(deleteServer(G1, 'prod')).toBe(true);
    expect(getDatabase().prepare("SELECT 1 FROM venom_secret_versions WHERE guild_id=? AND server_id=? AND kind='rcon_password'").get(G1, 'prod')).toBeUndefined();
    expect(getDatabase().prepare('SELECT status FROM venom_endpoint_claims WHERE onboarding_session_id=?').get(created.session.id)).toEqual({ status: 'released' });
  });
});

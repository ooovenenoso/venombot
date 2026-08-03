import { describe, expect, it, afterEach } from 'vitest';
import type { Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { rmSync } from 'node:fs';
import { connectActionErrorCode, startHealthServer } from '~/http/health.js';
import { __resetEnvForTests } from '~/env.js';
import { buildCommerceDashboardUrl, commerceCsrfToken, verifyCommerceSession } from '~/saas/commerce-link.js';
import { __resetDatabaseForTests, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';

let server: Server | null = null;
let databasePath: string | null = null;

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (!address || typeof address === 'string') {
        probe.close();
        reject(new Error('free_port_probe_failed'));
        return;
      }
      const { port } = address;
      probe.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
  __resetDatabaseForTests();
  if (databasePath) rmSync(databasePath, { force: true });
  databasePath = null;
  delete process.env.HEALTH_PORT;
  delete process.env.VENOM_HTTP_RATE_LIMIT_PER_MINUTE;
  delete process.env.VENOM_TRUSTED_PROXY_ADDRESSES;
  delete process.env.VENOM_COMMERCE_LINK_SECRET;
  delete process.env.VENOM_PUBLIC_BASE_URL;
  process.env.NODE_ENV = 'test';
  __resetEnvForTests();
});

async function start(configure?: (baseUrl: string) => void): Promise<string> {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  process.env.HEALTH_PORT = String(port);
  process.env.DISCORD_TOKEN = process.env.DISCORD_TOKEN || 'test-token';
  process.env.HOME_GUILD_ID = process.env.HOME_GUILD_ID || '123456789012345678';
  databasePath = `/tmp/venom-billing-routes-${process.pid}-${port}.sqlite`;
  const db = initDatabase(databasePath);
  runMigrations(db);
  db.prepare(`INSERT OR IGNORE INTO tenants (guild_id, display_name) VALUES (?, ?)`).run(process.env.HOME_GUILD_ID, 'Test guild');
  configure?.(baseUrl);
  __resetEnvForTests();
  const active = startHealthServer();
  server = active;
  if (!active.listening) await new Promise<void>((resolve) => active.once('listening', () => resolve()));
  return baseUrl;
}

describe('VenomBot billing HTTP routes', () => {
  it('maps Stripe platform-profile failures to an actionable dashboard explanation', () => {
    expect(connectActionErrorCode(new Error(
      'Stripe Connect 400: You must complete your platform profile to use Connect and create live connected accounts.',
    ))).toBe('platform_profile_incomplete');
    expect(connectActionErrorCode(new Error('unexpected Stripe failure'))).toBe('action_failed');
  });

  it('serves safe Checkout return pages without exposing health or debug data', async () => {
    const base = await start();
    const success = await fetch(`${base}/venom/billing/success?session_id=cs_test`);
    expect(success.status).toBe(200);
    expect(success.headers.get('content-type')).toContain('text/html');
    expect(await success.text()).toContain('Subscription received');

    const cancel = await fetch(`${base}/venom/billing/cancel`);
    expect(cancel.status).toBe(200);
    expect(await cancel.text()).toContain('Checkout cancelled');
  });

  it('serves public VenomBot legal policies with hardened browser headers', async () => {
    const base = await start();
    for (const [slug, title] of [
      ['terms', 'Terms of Service'],
      ['privacy', 'Privacy Policy'],
      ['refund', 'Refund and Cancellation Policy'],
      ['acceptable-use', 'Acceptable Use Policy'],
    ]) {
      const response = await fetch(`${base}/venom/legal/${slug}`);
      const body = await response.text();
      expect(response.status).toBe(200);
      expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(body).toContain(title);
      expect(body).toContain('VenomBot');
      expect(body.toLowerCase()).not.toContain('rustbridge');
    }
    const landing = await fetch(`${base}/venom/`);
    const landingBody = await landing.text();
    expect(landing.status).toBe(200);
    expect(landingBody).toContain('Run your Rust Console servers from Discord.');
    expect(landingBody).toContain('$15');
    expect(landingBody).toContain('Seven-day trial');
    expect(landingBody.toLowerCase()).not.toContain('rustbridge');
    const avatar = await fetch(`${base}/venom/assets/avatar.jpg`);
    const bytes = new Uint8Array(await avatar.arrayBuffer());
    expect(avatar.status).toBe(200);
    expect(avatar.headers.get('content-type')).toBe('image/jpeg');
    expect([...bytes.slice(0, 2)]).toEqual([0xff, 0xd8]);
  });

  it('separates minimal liveness from readiness and hides production debug routes', async () => {
    process.env.NODE_ENV = 'production';
    const base = await start();
    const health = await fetch(`${base}/healthz`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual(expect.objectContaining({ ok: true }));
    const healthText = await (await fetch(`${base}/healthz`)).text();
    expect(healthText).not.toContain('host');
    expect(healthText).not.toContain('rce');

    const ready = await fetch(`${base}/readyz`);
    expect([200, 503]).toContain(ready.status);
    expect(await ready.json()).toEqual(expect.objectContaining({ ready: expect.any(Boolean), checks: expect.any(Object) }));

    expect((await fetch(`${base}/debug/servers`)).status).toBe(404);
    expect((await fetch(`${base}/debug/send?serverId=x&cmd=say%20hello`)).status).toBe(404);
  });

  it('ignores spoofed forwarding headers from untrusted peers and enforces the bounded limiter', async () => {
    process.env.VENOM_HTTP_RATE_LIMIT_PER_MINUTE = '10';
    process.env.VENOM_TRUSTED_PROXY_ADDRESSES = '';
    const base = await start();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      const response = await fetch(`${base}/venom/billing/webhook`, {
        method: 'POST', body: '{}', headers: { 'x-forwarded-for': `198.51.100.${i}` },
      });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(503));
    expect(statuses[10]).toBe(429);
  });

  it('returns service unavailable for webhooks until Stripe Billing is initialized', async () => {
    const base = await start();
    const response = await fetch(`${base}/venom/billing/webhook`, { method: 'POST', body: '{}' });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, error: 'billing_unavailable' });
  });

  it('redeems fragment capabilities into Secure HttpOnly dashboard sessions', async () => {
    const secret = 'dashboard-session-test-secret-with-enough-entropy';
    const base = await start((baseUrl) => {
      process.env.VENOM_COMMERCE_LINK_SECRET = secret;
      process.env.VENOM_PUBLIC_BASE_URL = baseUrl;
    });
    const link = new URL(buildCommerceDashboardUrl(base, '123456789012345678', secret));
    const fragment = new URLSearchParams(link.hash.slice(1));

    const landing = await fetch(`${base}${link.pathname}`);
    expect(landing.status).toBe(200);
    expect(landing.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await landing.text()).toContain('/venom/connect/session');

    const redeemed = await fetch(`${base}/venom/connect/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(fragment)),
    });
    expect(redeemed.status).toBe(204);
    expect(redeemed.headers.get('set-cookie')).toContain('__Host-venom_connect_session=');
    expect(redeemed.headers.get('set-cookie')).toContain('HttpOnly');
    expect(redeemed.headers.get('set-cookie')).toContain('Secure');
    expect(redeemed.headers.get('set-cookie')).toContain('SameSite=Strict');
    expect(redeemed.headers.get('set-cookie')).toContain('Max-Age=3600');
    const replayed = await fetch(`${base}/venom/connect/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(fragment)),
    });
    expect(replayed.status).toBe(404);
    const cookie = String(redeemed.headers.get('set-cookie')).split(';')[0];
    const sessionValue = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
    const session = verifyCommerceSession(sessionValue, secret);
    expect(session).not.toBeNull();
    const logout = await fetch(`${base}/venom/connect/action`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie, origin: base },
      body: new URLSearchParams({
        action: 'logout',
        expires: session!.expires,
        csrf: commerceCsrfToken(session!.guildId, session!.expires, secret),
      }),
      redirect: 'manual',
    });
    expect(logout.status).toBe(303);
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');

    const crossSiteAction = await fetch(`${base}/venom/connect/action`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie,
        origin: 'https://evil.example',
      },
      body: new URLSearchParams({ action: 'refresh', csrf: 'forged', expires: fragment.get('expires') ?? '' }),
      redirect: 'manual',
    });
    expect(crossSiteAction.status).toBe(403);

    const unsupported = await fetch(`${base}/venom/connect/action`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: base },
      body: '{}',
      redirect: 'manual',
    });
    expect(unsupported.status).toBe(415);

    const oversizedAction = await fetch(`${base}/venom/connect/action`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie, origin: base },
      body: `padding=${'x'.repeat(17_000)}`,
      redirect: 'manual',
    });
    expect(oversizedAction.status).toBe(413);

    const oversizedSession = await fetch(`${base}/venom/connect/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ padding: 'x'.repeat(5000) }),
    });
    expect(oversizedSession.status).toBe(413);

    const rejected = await fetch(`${base}/venom/connect/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...Object.fromEntries(fragment), guild: '99999999999999999' }),
    });
    expect(rejected.status).toBe(404);
  });

  it('accepts Safari form posts without Origin only when session and CSRF are valid', async () => {
    const secret = 'safari-origin-fallback-test-secret-with-enough-entropy';
    const publicOrigin = 'https://venombot-web.vercel.app';
    const base = await start(() => {
      process.env.VENOM_COMMERCE_LINK_SECRET = secret;
      process.env.VENOM_PUBLIC_BASE_URL = publicOrigin;
    });
    const link = new URL(buildCommerceDashboardUrl(base, '123456789012345678', secret));
    const fragment = new URLSearchParams(link.hash.slice(1));
    const redeemed = await fetch(`${base}/venom/connect/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(fragment)),
    });
    expect(redeemed.status).toBe(204);
    const cookie = String(redeemed.headers.get('set-cookie')).split(';')[0];
    const sessionValue = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1));
    const session = verifyCommerceSession(sessionValue, secret);
    expect(session).not.toBeNull();
    const body = new URLSearchParams({
      action: 'logout',
      expires: session!.expires,
      csrf: commerceCsrfToken(session!.guildId, session!.expires, secret),
    });

    const safariSameOrigin = await fetch(`${base}/venom/connect/action`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie,
      },
      body,
      redirect: 'manual',
    });
    expect(safariSameOrigin.status).toBe(303);

    const embeddedWebview = await fetch(`${base}/venom/connect/action`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie,
        origin: 'null',
      },
      body,
      redirect: 'manual',
    });
    expect(embeddedWebview.status).toBe(303);

    const forgedCsrf = await fetch(`${base}/venom/connect/action`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie,
      },
      body: new URLSearchParams({ action: 'refresh', csrf: 'forged', expires: session!.expires }),
      redirect: 'manual',
    });
    expect(forgedCsrf.status).toBe(403);
  });
});

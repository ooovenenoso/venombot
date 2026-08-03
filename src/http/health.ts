import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getLogger } from '../logger.js';
import { getClient } from '../discord/client.js';
import { rce } from '../rce/bridge.js';
import { getDatabase } from '../db/connection.js';
import {
  buildPlayerKey,
  formatKd as formatKdRatio,
  getStats,
} from '../db/repositories/player-stats.js';
import {
  formatSayLine,
  formatKillEmbed,
} from '../modules/killfeed/messages.js';
import type { ClassifiedParticipant, KillType } from '../modules/killfeed/classifier.js';
import { getVenomBillingService } from '../modules/venom/index.js';
import { loadEnv } from '../env.js';
import { validatePersistedSecrets } from '../saas/secret-readiness.js';
import { renderLegalPage, type LegalDocument } from './legal.js';
import { renderLandingPage } from './landing.js';
import { renderConnectDashboard, renderConnectPortal, type ConnectPortalSnapshot } from './connect-portal.js';
import { getConnectService } from '../saas/connect-service.js';
import { claimConnectDashboardCapability, disconnectConnectAccount, findConnectAccountByStripeId, getConnectAccount } from '../db/repositories/venom-connect.js';
import { createHash } from 'node:crypto';
import {
  commerceCsrfToken,
  createCommerceSession,
  verifyCommerceCsrf,
  verifyCommerceDashboardCapability,
  verifyCommercePortalToken,
  verifyCommerceSession,
  type CommercePortalAction,
} from '../saas/commerce-link.js';
import { resolveClientIp } from './client-ip.js';

let startedAt = Date.now();

function billingPage(title: string, message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{margin:0;background:#080b12;color:#eef2ff;font-family:system-ui;display:grid;place-items:center;min-height:100vh}.card{max-width:560px;margin:24px;padding:36px;border:1px solid #273249;border-radius:20px;background:#101725;box-shadow:0 24px 80px #0008}h1{color:#a78bfa}p{line-height:1.6;color:#cbd5e1}</style></head><body><main class="card"><h1>${title}</h1><p>${message}</p><p>You can close this page and return to Discord.</p></main></body></html>`;
}

async function readRawBody(req: import('node:http').IncomingMessage, maxBytes = 1_000_000): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) throw new Error('request_body_too_large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const CONNECT_COOKIE = '__Host-venom_connect_session';

function cookieValue(header: string | undefined, name: string): string {
  for (const part of String(header ?? '').split(';')) {
    const [candidate, ...rest] = part.trim().split('=');
    if (candidate === name) {
      try { return decodeURIComponent(rest.join('=')); } catch { return ''; }
    }
  }
  return '';
}

function portalSnapshot(guildId: string): ConnectPortalSnapshot | null {
  const account = getConnectAccount(guildId);
  const current = account?.stripeAccountId ? findConnectAccountByStripeId(account.stripeAccountId) : account;
  if (!current) return null;
  return {
    stripeAccountId: current.stripeAccountId,
    onboardingState: current.onboardingState,
    chargesEnabled: current.chargesEnabled,
    payoutsEnabled: current.payoutsEnabled,
    detailsSubmitted: current.detailsSubmitted,
    requirementsDisabledReason: current.requirementsDisabledReason,
    defaultCurrency: current.defaultCurrency,
    country: current.country,
    applicationFeeBps: current.applicationFeeBps,
    email: current.email,
    disconnectedAt: current.disconnectedAt,
    disconnectedReason: current.disconnectedReason,
  };
}

function dashboardHeaders(withScript = false): Record<string, string> {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; ${withScript ? "script-src 'unsafe-inline'; connect-src 'self';" : ''} form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  };
}

function isTrustedDashboardActionOrigin(
  req: import('node:http').IncomingMessage,
  publicBaseUrl: string,
): boolean {
  if (!publicBaseUrl) return false;
  let expected: URL;
  try { expected = new URL(publicBaseUrl); } catch { return false; }
  const suppliedOrigin = String(req.headers.origin ?? '').trim();
  return !suppliedOrigin || suppliedOrigin === 'null' || suppliedOrigin === expected.origin;
}

export function connectActionErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /complete your platform profile/i.test(message)
    ? 'platform_profile_incomplete'
    : 'action_failed';
}

function connectMessage(kind: 'notice' | 'error', code: string): string | null {
  const messages: Record<string, string> = kind === 'notice' ? {
    refreshed: 'Stripe status refreshed.',
    disabled: 'Stripe Connect is disabled for this guild. Existing records were preserved.',
  } : {
    invalid_form: 'Check the email and country, then try again.',
    country_not_supported: 'Stripe does not support that account country. Puerto Rico businesses should select United States.',
    connect_unavailable: 'Stripe Connect is temporarily unavailable.',
    no_account: 'No Stripe account is linked to this guild yet.',
    disconnect_blocked: 'Disconnect is blocked while this guild has pending Connect checkouts.',
    platform_profile_incomplete: 'Stripe blocked Connect because the platform profile is incomplete. Sign in at https://dashboard.stripe.com/connect/accounts/overview, complete the Connect platform questionnaire, then return here and try again.',
    action_failed: 'The action could not be completed. No unsafe changes were applied.',
  };
  return messages[code] ?? null;
}

export function startHealthServer(): import('node:http').Server {
  const log = getLogger();
  const env = loadEnv();
  const port = env.HEALTH_PORT;
  const rateWindows = new Map<string, { startedAt: number; count: number }>();
  let lastRateCleanupAt = 0;
  const allowWebhookRequest = (key: string, now = Date.now()): boolean => {
    if (now - lastRateCleanupAt >= 60_000) {
      for (const [candidate, window] of rateWindows) {
        if (now - window.startedAt >= 60_000) rateWindows.delete(candidate);
      }
      lastRateCleanupAt = now;
    }
    const current = rateWindows.get(key);
    if (!current || now - current.startedAt >= 60_000) {
      if (!current && rateWindows.size >= 10_000) return false;
      rateWindows.set(key, { startedAt: now, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= env.VENOM_HTTP_RATE_LIMIT_PER_MINUTE;
  };
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (process.env.NODE_ENV === 'production' && pathname.startsWith('/debug/')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'not_found' }));
      return;
    }
    const legalDocument = ({
      '/venom/legal/terms': 'terms',
      '/venom/legal/privacy': 'privacy',
      '/venom/legal/refund': 'refund',
      '/venom/legal/acceptable-use': 'acceptable-use',
    } as Record<string, LegalDocument | undefined>)[pathname];
    const brandAsset = ({
      '/venom/assets/avatar.jpg': 'venombot-avatar-1024.jpg',
      '/venom/assets/banner.jpg': 'venombot-banner-1280x720.jpg',
    } as Record<string, string | undefined>)[pathname];
    if (req.method === 'GET' && (pathname === '/venom' || pathname === '/venom/')) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      });
      res.end(renderLandingPage(env.DISCORD_CLIENT_ID, env.VENOM_SUPPORT_EMAIL));
    } else if (req.method === 'GET' && brandAsset) {
      try {
        const image = readFileSync(resolve(process.cwd(), 'assets', 'branding', brandAsset));
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': image.length,
          'Cache-Control': 'public, max-age=86400, immutable',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(image);
      } catch {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'brand_asset_missing' }));
      }
    } else if (req.method === 'GET' && legalDocument) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      });
      res.end(renderLegalPage(legalDocument, env.VENOM_SUPPORT_EMAIL));
    } else if (req.method === 'GET' && pathname === '/venom/billing/success') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(billingPage('Subscription received', 'Stripe is confirming your VenomBot membership. Activation is synchronized automatically and normally appears in Discord within 30 seconds.'));
    } else if (req.method === 'GET' && pathname === '/venom/billing/cancel') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(billingPage('Checkout cancelled', 'No VenomBot subscription change was confirmed. You may restart checkout from Discord whenever you are ready.'));
    } else if (req.method === 'GET' && pathname === '/venom/billing/return') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(billingPage('Billing portal complete', 'Your Stripe billing changes will be synchronized with VenomBot automatically.'));
    } else if (req.method === 'POST' && pathname === '/venom/billing/webhook') {
      const rateKey = resolveClientIp(req.socket.remoteAddress, req.headers['x-forwarded-for'], env.VENOM_TRUSTED_PROXY_ADDRESSES);
      if (!allowWebhookRequest(rateKey)) {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' });
        res.end(JSON.stringify({ ok: false, error: 'rate_limited' }));
        return;
      }
      const billing = getVenomBillingService();
      if (!billing) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'billing_unavailable' }));
        return;
      }
      try {
        const rawBody = await readRawBody(req, env.VENOM_HTTP_BODY_MAX_BYTES);
        const signature = String(req.headers['stripe-signature'] ?? '');
        const result = await billing.verifyAndHandleWebhook(rawBody, signature);
        if (!result.ok) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === 'request_body_too_large';
        log.warn({ err: error }, 'VenomBot Stripe webhook failed');
        res.writeHead(tooLarge ? 413 : 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: tooLarge ? 'request_body_too_large' : 'webhook_processing_failed' }));
      }
    } else if (req.method === 'POST' && pathname === '/stripe/connect') {
      const rateKey = resolveClientIp(req.socket.remoteAddress, req.headers['x-forwarded-for'], env.VENOM_TRUSTED_PROXY_ADDRESSES);
      if (!allowWebhookRequest(rateKey)) {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' });
        res.end(JSON.stringify({ ok: false, error: 'rate_limited' }));
        return;
      }
      const connect = getConnectService();
      if (!connect.hasClient() || !connect.getWebhookSecret()) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'connect_webhook_disabled' }));
        return;
      }
      try {
        const rawBody = await readRawBody(req, env.VENOM_HTTP_BODY_MAX_BYTES);
        const signature = String(req.headers['stripe-signature'] ?? '');
        const client = connect.getClient();
        const verified = client.verifyWebhookSignature(rawBody, signature);
        if (!verified.ok) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: verified.reason }));
          return;
        }
        const event = verified.event;
        const eventId = String(event?.id ?? '');
        const eventType = String(event?.type ?? '');
        if (!eventId || !eventType) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'invalid_connect_event' }));
          return;
        }
        const accountId = event?.account ? String(event.account) : null;
        const livemode = Boolean(event?.livemode);
        const payloadHash = createHash('sha256').update(rawBody, 'utf8').digest('hex');
        const persist = connect.ingestEvent({
          eventId, stripeAccountId: accountId, eventType, livemode,
          payloadHash, payloadJson: rawBody,
        });
        if (!persist.inserted) {
          if (persist.inFlight) {
            res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '5' });
            res.end(JSON.stringify({ ok: false, error: 'connect_event_in_flight' }));
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, idempotent: true }));
          }
          return;
        }
        try {
          if (accountId && (
            eventType === 'account.updated' ||
            eventType === 'capability.updated' ||
            eventType === 'payout.paid' ||
            eventType === 'payout.failed'
          )) {
            const refreshed = await connect.refreshAccount(accountId);
            if (!refreshed) throw new Error('connect_account_refresh_failed');
          }
          if (
            eventType === 'checkout.session.completed' ||
            eventType === 'checkout.session.expired' ||
            eventType === 'checkout.session.async_payment_failed'
          ) {
            // AgentSupport no longer accepts Stripe payments (Economy-only).
            // Checkout sessions from the SaaS billing flow are handled
            // separately in the /api/billing webhook; we simply log Connect
            // checkout events here so they remain idempotent.
            log.info({ eventId, eventType, account: accountId }, 'Ignoring Connect checkout event for AgentSupport (Economy-only).');
          }
          connect.markProcessed(eventId, null);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, eventId, eventType, account: accountId }));
        } catch (handlerErr) {
          connect.markProcessed(eventId, handlerErr instanceof Error ? handlerErr.message : String(handlerErr));
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'connect_handler_failed' }));
        }
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === 'request_body_too_large';
        log.warn({ err: error }, 'VenomBot Connect webhook failed');
        res.writeHead(tooLarge ? 413 : 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: tooLarge ? 'request_body_too_large' : 'connect_webhook_failed' }));
      }
    } else if (req.method === 'POST' && pathname === '/venom/connect/session') {
      const rateKey = resolveClientIp(req.socket.remoteAddress, req.headers['x-forwarded-for'], env.VENOM_TRUSTED_PROXY_ADDRESSES);
      if (!allowWebhookRequest(`connect-session:${rateKey}`)) {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' });
        res.end(JSON.stringify({ ok: false, error: 'rate_limited' }));
        return;
      }
      if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
        res.writeHead(415, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'unsupported_media_type' }));
        return;
      }
      try {
        const input = JSON.parse(await readRawBody(req, 4096));
        const guildId = String(input?.guild ?? '');
        const expires = String(input?.expires ?? '');
        const nonce = String(input?.nonce ?? '');
        const token = String(input?.token ?? '');
        const secret = env.VENOM_COMMERCE_LINK_SECRET ?? '';
        if (!verifyCommerceDashboardCapability(guildId, expires, nonce, token, secret)
          || !claimConnectDashboardCapability(guildId, nonce, Number(expires))) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'not_found' }));
          return;
        }
        const maxAge = 3600;
        const sessionExpires = String(Math.floor(Date.now() / 1000) + maxAge);
        const session = createCommerceSession(guildId, sessionExpires, secret);
        res.writeHead(204, {
          'Set-Cookie': `${CONNECT_COOKIE}=${encodeURIComponent(session)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        });
        res.end();
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === 'request_body_too_large';
        res.writeHead(tooLarge ? 413 : 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: tooLarge ? 'request_body_too_large' : 'invalid_session_request' }));
      }
    } else if (req.method === 'GET' && pathname === '/venom/connect/handoff') {
      res.writeHead(200, dashboardHeaders(true));
      res.end(renderConnectDashboard({ authenticated: false }));
    } else if (req.method === 'GET' && pathname === '/venom/connect') {
      const secret = env.VENOM_COMMERCE_LINK_SECRET ?? '';
      const session = verifyCommerceSession(cookieValue(req.headers.cookie, CONNECT_COOKIE), secret);
      if (!session) {
        res.writeHead(200, dashboardHeaders(true));
        res.end(renderConnectDashboard({ authenticated: false }));
        return;
      }
      let guildName = `Discord guild ${session.guildId}`;
      try { guildName = getClient().guilds.cache.get(session.guildId)?.name ?? guildName; } catch {}
      const dashboardUrl = new URL(req.url ?? '/venom/connect', 'http://localhost');
      const noticeCode = String(dashboardUrl.searchParams.get('notice') ?? '');
      const errorCode = String(dashboardUrl.searchParams.get('error') ?? '');
      res.writeHead(200, dashboardHeaders(false));
      res.end(renderConnectDashboard({
        authenticated: true,
        guildId: session.guildId,
        guildName,
        status: portalSnapshot(session.guildId),
        csrfToken: commerceCsrfToken(session.guildId, session.expires, secret),
        sessionExpires: session.expires,
        notice: connectMessage('notice', noticeCode),
        error: connectMessage('error', errorCode),
      }));
    } else if (req.method === 'POST' && pathname === '/venom/connect/action') {
      const rateKey = resolveClientIp(req.socket.remoteAddress, req.headers['x-forwarded-for'], env.VENOM_TRUSTED_PROXY_ADDRESSES);
      if (!allowWebhookRequest(`connect-action:${rateKey}`)) {
        res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60' });
        res.end('Too many requests');
        return;
      }
      if (!isTrustedDashboardActionOrigin(req, env.VENOM_PUBLIC_BASE_URL)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      const secret = env.VENOM_COMMERCE_LINK_SECRET ?? '';
      const session = verifyCommerceSession(cookieValue(req.headers.cookie, CONNECT_COOKIE), secret);
      if (!session) {
        res.writeHead(303, { Location: '/venom/connect', 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/x-www-form-urlencoded')) {
        res.writeHead(415, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Unsupported media type');
        return;
      }
      try {
        const form = new URLSearchParams(await readRawBody(req, 16_384));
        const csrf = String(form.get('csrf') ?? '');
        const expires = String(form.get('expires') ?? '');
        if (expires !== session.expires || !verifyCommerceCsrf(session.guildId, session.expires, csrf, secret)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        const action = String(form.get('action') ?? '');
        if (action === 'logout') {
          res.writeHead(303, {
            Location: '/venom/connect',
            'Cache-Control': 'no-store',
            'Set-Cookie': `${CONNECT_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`,
          });
          res.end();
          return;
        }
        const connect = getConnectService();
        if (!connect.isEnabled() || !connect.hasClient() || !env.VENOM_PUBLIC_BASE_URL) {
          res.writeHead(303, { Location: '/venom/connect?error=connect_unavailable', 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        if (action === 'start') {
          const email = String(form.get('email') ?? '').trim().toLowerCase();
          const country = 'US';
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
            res.writeHead(303, { Location: '/venom/connect?error=invalid_form', 'Cache-Control': 'no-store' });
            res.end();
            return;
          }
          const supported = await connect.getClient().isCountrySupported(country);
          if (!supported) {
            res.writeHead(303, { Location: '/venom/connect?error=country_not_supported', 'Cache-Control': 'no-store' });
            res.end();
            return;
          }
          const link = await connect.startOnboarding(session.guildId, email, country, env.VENOM_PUBLIC_BASE_URL, true);
          res.writeHead(303, { Location: link.url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
          res.end();
          return;
        }
        if (action === 'refresh') {
          const account = getConnectAccount(session.guildId);
          if (!account) {
            res.writeHead(303, { Location: '/venom/connect?error=no_account', 'Cache-Control': 'no-store' });
            res.end();
            return;
          }
          const refreshed = await connect.refreshAccount(account.stripeAccountId);
          res.writeHead(303, { Location: refreshed ? '/venom/connect?notice=refreshed' : '/venom/connect?error=action_failed', 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        if (action === 'disable') {
          const reason = String(form.get('reason') ?? '').trim();
          const confirmation = String(form.get('confirm') ?? '');
          if (confirmation !== 'DISCONNECT' || !reason || reason.length > 200) {
            res.writeHead(303, { Location: '/venom/connect?error=invalid_form', 'Cache-Control': 'no-store' });
            res.end();
            return;
          }
          try {
            disconnectConnectAccount(session.guildId, reason);
          } catch (error) {
            const blocked = error instanceof Error && /pending_connect_proposals/.test(error.message);
            res.writeHead(303, { Location: blocked ? '/venom/connect?error=disconnect_blocked' : '/venom/connect?error=action_failed', 'Cache-Control': 'no-store' });
            res.end();
            return;
          }
          res.writeHead(303, { Location: '/venom/connect?notice=disabled', 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Unknown action');
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === 'request_body_too_large';
        log.warn({ err: error instanceof Error ? error.message : String(error), guildId: session.guildId }, 'Connect dashboard action failed');
        if (tooLarge) {
          res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Request body too large');
        } else {
          res.writeHead(303, { Location: `/venom/connect?error=${connectActionErrorCode(error)}`, 'Cache-Control': 'no-store' });
          res.end();
        }
      }
    } else if (req.method === 'GET' && pathname.startsWith('/venom/commerce/')) {
      const commerceUrl = new URL(req.url ?? '/', 'http://localhost');
      const subpath = pathname.replace('/venom/commerce/', '');
      if (!['status', 'return', 'refresh'].includes(subpath)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'not_found' }));
        return;
      }
      const token = String(commerceUrl.searchParams.get('token') ?? '');
      const expires = String(commerceUrl.searchParams.get('expires') ?? '');
      const guildId = String(commerceUrl.searchParams.get('guild') ?? '');
      const linkSecret = env.VENOM_COMMERCE_LINK_SECRET ?? '';
      if (!verifyCommercePortalToken(guildId, subpath as CommercePortalAction, token, expires, linkSecret)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'not_found' }));
        return;
      }
      if (!/^\d{5,32}$/.test(guildId)) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderConnectPortal({ page: 'error', guildId: '', status: null, message: 'invalid_guild' }));
        return;
      }
      const snapshot = getConnectAccount(guildId);
      const ref = snapshot?.stripeAccountId ? findConnectAccountByStripeId(snapshot.stripeAccountId) : snapshot;
      const connect = getConnectService();
      let page: 'status' | 'return' | 'refresh' | 'error' = 'status';
      let message: string | null = null;
      if (subpath === 'status') page = 'status';
      else if (subpath === 'return') {
        page = 'return';
        if (connect.isEnabled() && connect.hasClient() && snapshot) {
          connect.refreshAccount(snapshot.stripeAccountId).catch(() => null);
        }
      } else if (subpath === 'refresh') {
        if (!snapshot || snapshot.disconnectedAt || !connect.isEnabled() || !connect.hasClient() || !env.VENOM_PUBLIC_BASE_URL) {
          res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(renderConnectPortal({ page: 'error', guildId, status: null, message: 'onboarding_refresh_unavailable' }));
          return;
        }
        try {
          const freshLink = await connect.startOnboarding(
            guildId,
            snapshot.email ?? '',
            snapshot.country ?? 'US',
            env.VENOM_PUBLIC_BASE_URL,
            false,
          );
          res.writeHead(303, { Location: freshLink.url, 'Cache-Control': 'no-store' });
          res.end();
          return;
        } catch (error) {
          log.warn({ err: error instanceof Error ? error.message : String(error), guildId }, 'Connect onboarding link refresh failed');
          res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(renderConnectPortal({ page: 'error', guildId, status: null, message: 'onboarding_refresh_failed' }));
          return;
        }
      } else {
        page = 'error';
        message = `unknown_commerce_path`;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
        'Cache-Control': 'no-store',
      });
      const portalSnapshot = snapshot && ref
        ? {
            stripeAccountId: ref.stripeAccountId,
            onboardingState: ref.onboardingState,
            chargesEnabled: ref.chargesEnabled,
            payoutsEnabled: ref.payoutsEnabled,
            detailsSubmitted: ref.detailsSubmitted,
            requirementsDisabledReason: ref.requirementsDisabledReason,
            defaultCurrency: ref.defaultCurrency,
            country: ref.country,
            applicationFeeBps: ref.applicationFeeBps,
            email: ref.email,
            disconnectedAt: ref.disconnectedAt,
            disconnectedReason: ref.disconnectedReason,
          }
        : null;
      res.end(renderConnectPortal({
        page,
        guildId,
        status: portalSnapshot,
        message,
      }));
    } else if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, uptimeMs: Date.now() - startedAt }));
    } else if (pathname === '/readyz') {
      const checks = { database: false, discord: false, billing: false, encryptedRcon: false, encryptedWebhooks: false, connect: !env.VENOM_AGENT_COMMERCE_USE_CONNECT };
      try {
        const db = getDatabase();
        db.prepare('SELECT 1').get();
        checks.database = true;
        const persistedSecrets = validatePersistedSecrets();
        checks.encryptedRcon = persistedSecrets.rcon;
        checks.encryptedWebhooks = persistedSecrets.webhooks;
      } catch {}
      try { checks.discord = getClient().isReady(); } catch {}
      checks.billing = getVenomBillingService() != null;
      if (env.VENOM_AGENT_COMMERCE_USE_CONNECT) {
        try {
          const connect = getConnectService();
          checks.connect = Boolean(
            connect.isEnabled() &&
            connect.hasClient() &&
            connect.getWebhookSecret() &&
            env.VENOM_PUBLIC_BASE_URL &&
            env.VENOM_COMMERCE_LINK_SECRET
          );
        } catch {
          checks.connect = false;
        }
      }
      const ready = Object.values(checks).every(Boolean);
      res.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ready, checks }));
    } else if (pathname === '/metrics') {
      const lines = [
        '# HELP venombot_uptime_seconds Process uptime.',
        '# TYPE venombot_uptime_seconds gauge',
        `venombot_uptime_seconds ${Math.floor((Date.now() - startedAt) / 1000)}`,
        '# HELP venombot_process_resident_memory_bytes Resident memory.',
        '# TYPE venombot_process_resident_memory_bytes gauge',
        `venombot_process_resident_memory_bytes ${process.memoryUsage().rss}`,
      ];
      try {
        const db = getDatabase();
        const servers = (db.prepare('SELECT count(*) AS n FROM servers').get() as any).n;
        lines.push('# HELP venombot_servers_total Persisted gameservers.', '# TYPE venombot_servers_total gauge', `venombot_servers_total ${servers}`);
        const memberships = db.prepare('SELECT membership_status AS status,count(*) AS n FROM venom_subscriptions GROUP BY membership_status').all() as Array<{ status: string; n: number }>;
        lines.push('# HELP venombot_memberships Memberships by status.', '# TYPE venombot_memberships gauge');
        for (const row of memberships) lines.push(`venombot_memberships{status="${row.status.replace(/[^a-z_]/g, '')}"} ${row.n}`);
      } catch {}
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`${lines.join('\n')}\n`);
    } else if (req.url === '/debug/servers') {
      // Sanity-check endpoint: list every server row in the DB (no password).
      try {
        const db = getDatabase();
        const rows = db
          .prepare(
            'SELECT id, guild_id, label, host, port, created_at, updated_at FROM servers ORDER BY id',
          )
          .all();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, count: rows.length, servers: rows }));
      } catch (e: any) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String(e?.message ?? e) }));
      }
    } else if (req.url?.startsWith('/debug/send')) {
      const url = new URL(req.url, 'http://localhost');
      const serverId = url.searchParams.get('serverId');
      const cmd = url.searchParams.get('cmd');
      if (!serverId || !cmd) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'serverId and cmd required' }));
        return;
      }
      try {
        const db = getDatabase();
        const srv = db.prepare('SELECT * FROM servers WHERE id=?').get(serverId) as any;
        if (!srv) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'server not found' }));
          return;
        }
        const result = await rce.sendCommand(srv.guild_id, serverId, cmd);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, serverId, cmd, result: result ?? null }));
      } catch (e: any) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String(e?.message ?? e) }));
      }
    } else if (req.url === '/debug/commands') {
      // List slash commands the bot has loaded in this process.
      // Source of truth for "did my /control command make it into the build?".
      try {
        const { slashCommandData } = await import('../discord/slash-registry.js');
        const summary = (slashCommandData as any[]).map((c) => ({
          name: c.name,
          description: (c.description ?? '').slice(0, 80),
          default_member_permissions: c.default_member_permissions ?? null,
          subcommands: (c.options ?? [])
            .filter((o: any) => o.type === 1)
            .map((o: any) => ({
              name: o.name,
              options: (o.options ?? []).map((oo: any) => ({
                name: oo.name,
                type: oo.type,
                required: oo.required ?? false,
                autocomplete: oo.autocomplete ?? false,
                choices: oo.choices ?? null,
              })),
            })),
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, count: summary.length, commands: summary }));
      } catch (e: any) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String(e?.message ?? e) }));
      }
    } else if (req.url?.startsWith('/debug/preview-kill')) {
      // Synthesise a kill event in-memory and return the exact strings
      // the killfeed listener would produce for it. Two purposes:
      //
      //  1. Verify the listener's `say` body without spinning up a
      //     real kill on the game server.
      //  2. Compare the rendered output against what Discord shows
      //     when the same kill happens for real, to catch any client-
      //     side rendering quirks (e.g. bold tags collapsing).
      //
      // Query parameters:
      //   serverId  (required)
      //   guildId   (required — matches the discriminator the listener uses)
      //   victim    (required — ign)
      //   vSteamId  (optional — for stable player_key)
      //   killer    (required — ign)
      //   kSteamId  (optional)
      //   vType     (Player|Npc|Entity|Natural — default Player)
      //   kType     (Player|Npc|Entity|Natural — default Player)
      //   entityId  (optional — for Npc/Entity/Natural killer)
      const url = new URL(req.url, 'http://localhost');
      const guildId = url.searchParams.get('guildId');
      const serverId = url.searchParams.get('serverId');
      const victimIgn = url.searchParams.get('victim');
      const killerIgn = url.searchParams.get('killer');
      if (!guildId || !serverId || !victimIgn || !killerIgn) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: false,
            error: 'guildId, serverId, victim, killer required',
          }),
        );
        return;
      }
      const vType = (url.searchParams.get('vType') ?? 'Player') as KillType;
      const kType = (url.searchParams.get('kType') ?? 'Player') as KillType;
      const vSteamId = url.searchParams.get('vSteamId');
      const kSteamId = url.searchParams.get('kSteamId');
      const entityId = url.searchParams.get('entityId');

      // Run the participants through the real classifier so the
      // preview matches what the listener would render (e.g. turning
      // a numeric scientist id "4646912" into "Scientist").
      const { classify } = await import('../modules/killfeed/classifier.js');
      const victim: ClassifiedParticipant = await classify({
        id: vSteamId ?? entityId ?? '',
        name: victimIgn,
        type: vType,
      } as any);
      const killer: ClassifiedParticipant = await classify({
        id: kSteamId ?? '',
        name: killerIgn,
        type: kType,
      } as any);

      // Compute the KD the listener would compute at this point, WITHOUT
      // actually writing to the DB (preview mode is read-only).
      const db = getDatabase();
      const computeKd = (
        type: KillType,
        steamId: string | null,
        ign: string,
        field: 'kills' | 'deaths',
      ): string | null => {
        if (type !== 'Player') return null;
        const { playerKey } = buildPlayerKey({ steamId, ign });
        const row = getStats(db, { serverId, playerKey });
        if (!row) return null;
        const simulated = { ...row };
        if (field === 'kills') simulated.kills += 1;
        else simulated.deaths += 1;
        return formatKdRatio(simulated.kills / Math.max(simulated.deaths, 1));
      };
      const victimKd = computeKd(vType, vSteamId, victimIgn, 'deaths');
      const killerKd = computeKd(kType, kSteamId, killerIgn, 'kills');

      const say = formatSayLine({ victim, killer, victimKd, killerKd });
      // Mirror what the listener does: look up the human label so the
      // embed title shows "<label> · Kill" instead of just "Kill".
      const { getServer } = await import(
        '../db/repositories/servers.js'
      );
      const serverRow = getServer(guildId, serverId);
      const serverLabel = serverRow?.label ?? serverId;
      const embed = formatKillEmbed({
        victim,
        killer,
        serverId,
        serverLabel,
        killedAt: Date.now(),
        victimKd,
        killerKd,
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          inputs: {
            guildId,
            serverId,
            victimIgn,
            vType,
            vSteamId,
            killerIgn,
            kType,
            kSteamId,
            entityId,
          },
          kd: { victimKd, killerKd },
          say,
          embed,
          // The exact RCE command the listener would send (no quotes — the
          // gameserver does its own whitespace splitting).
          sayCommand: `say ${say}`,
        }, null, 2),
      );
    } else if (req.url?.startsWith('/debug/trigger-kill')) {
      // Invoke the real killfeed listener with a synthetic payload
      // (does NOT call rce.sendCommand directly — it goes through
      // the listener's full pipeline including the rate-limited
      // say-queue). Useful for exercising the queue without firing
      // 10 kills in a row in-game.
      //
      // Same query params as /debug/preview-kill.
      const url = new URL(req.url, 'http://localhost');
      const guildId = url.searchParams.get('guildId');
      const serverId = url.searchParams.get('serverId');
      const victimIgn = url.searchParams.get('victim');
      const killerIgn = url.searchParams.get('killer');
      if (!guildId || !serverId || !victimIgn || !killerIgn) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: false,
            error: 'guildId, serverId, victim, killer required',
          }),
        );
        return;
      }
      const vType = (url.searchParams.get('vType') ?? 'Player') as KillType;
      const kType = (url.searchParams.get('kType') ?? 'Player') as KillType;
      const vSteamId = url.searchParams.get('vSteamId');
      const kSteamId = url.searchParams.get('kSteamId');
      const entityId = url.searchParams.get('entityId');

      const { handlePlayerKill } = await import(
        '../modules/killfeed/listener.js'
      );
      const { getClient } = await import('../discord/client.js');
      const ctx = {
        log: getLogger().child({ trigger: 'debug-trigger-kill' }),
        client: getClient(),
        rce,
      };
      await handlePlayerKill(ctx as any, {
        server: { identifier: `${guildId}:${serverId}` },
        victim: {
          id: vSteamId ?? entityId ?? '',
          name: victimIgn,
          type: vType,
        },
        killer: {
          id: kSteamId ?? '',
          name: killerIgn,
          type: kType,
          player: kSteamId ? { id: kSteamId } : undefined,
        },
      } as any);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, triggered: true }));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  server.requestTimeout = env.VENOM_HTTP_REQUEST_TIMEOUT_MS;
  server.headersTimeout = Math.min(10_000, env.VENOM_HTTP_REQUEST_TIMEOUT_MS);
  server.keepAliveTimeout = 5_000;
  server.maxRequestsPerSocket = 100;
  server.listen(port, '127.0.0.1', () =>
    log.info({ port }, 'VenomBot HTTP server listening with /healthz and /readyz'),
  );
  return server;
}

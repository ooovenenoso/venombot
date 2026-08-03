import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type CommercePortalAction = 'status' | 'return' | 'refresh';

function tokenFor(guildId: string, action: CommercePortalAction, expires: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`venombot-commerce:v1:${action}:${guildId}:${expires}`, 'utf8')
    .digest('hex');
}

function dashboardTokenFor(guildId: string, expires: string, nonce: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`venombot-commerce:v2:manage:${guildId}:${expires}:${nonce}`, 'utf8')
    .digest('hex');
}

export function buildCommercePortalUrl(
  publicBaseUrl: string,
  action: CommercePortalAction,
  guildId: string,
  secret: string,
  ttlSeconds = 3600,
): string {
  if (!secret) throw new Error('VENOM_COMMERCE_LINK_SECRET is not configured');
  const url = new URL(`/venom/commerce/${action}`, publicBaseUrl);
  const expires = String(Math.floor(Date.now() / 1000) + Math.max(60, Math.min(86_400, Math.floor(ttlSeconds))));
  url.searchParams.set('guild', guildId);
  url.searchParams.set('expires', expires);
  url.searchParams.set('token', tokenFor(guildId, action, expires, secret));
  return url.toString();
}

/**
 * Discord-safe capability URL. Bearer material stays in the fragment, so it
 * never reaches Nginx access logs or referrer headers. The dashboard exchanges
 * it for a short-lived HttpOnly session cookie.
 */
export function buildCommerceDashboardUrl(
  publicBaseUrl: string,
  guildId: string,
  secret: string,
  ttlSeconds = 900,
): string {
  if (!secret) throw new Error('VENOM_COMMERCE_LINK_SECRET is not configured');
  const url = new URL('/venom/connect/handoff', publicBaseUrl);
  const expires = String(Math.floor(Date.now() / 1000) + Math.max(60, Math.min(3600, Math.floor(ttlSeconds))));
  const nonce = randomBytes(16).toString('hex');
  url.hash = new URLSearchParams({
    guild: guildId,
    expires,
    nonce,
    token: dashboardTokenFor(guildId, expires, nonce, secret),
  }).toString();
  return url.toString();
}

export function verifyCommerceDashboardCapability(
  guildId: string,
  expires: string,
  nonce: string,
  suppliedToken: string,
  secret: string,
): boolean {
  if (!/^\d{5,32}$/.test(guildId) || !/^\d{10}$/.test(expires) || !/^[a-f0-9]{32}$/.test(nonce) || !suppliedToken || !secret) return false;
  const expiresAt = Number(expires);
  if (!Number.isSafeInteger(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) return false;
  const expected = Buffer.from(dashboardTokenFor(guildId, expires, nonce, secret), 'utf8');
  const supplied = Buffer.from(suppliedToken, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function sessionSignature(guildId: string, expires: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`venombot-commerce-session:v1:${guildId}:${expires}`, 'utf8')
    .digest('hex');
}

export function createCommerceSession(guildId: string, expires: string, secret: string): string {
  if (!secret || !/^\d{5,32}$/.test(guildId) || !/^\d{10}$/.test(expires) || Number(expires) < Math.floor(Date.now() / 1000)) {
    throw new Error('Cannot create an expired or invalid commerce session');
  }
  return Buffer.from(`${guildId}:${expires}:${sessionSignature(guildId, expires, secret)}`, 'utf8').toString('base64url');
}

export function verifyCommerceSession(value: string, secret: string): { guildId: string; expires: string } | null {
  if (!value || !secret) return null;
  let decoded = '';
  try { decoded = Buffer.from(value, 'base64url').toString('utf8'); } catch { return null; }
  const [guildId, expires, suppliedSignature, extra] = decoded.split(':');
  if (extra !== undefined || !/^\d{5,32}$/.test(guildId ?? '') || !/^\d{10}$/.test(expires ?? '')) return null;
  if (Number(expires) < Math.floor(Date.now() / 1000)) return null;
  const expected = Buffer.from(sessionSignature(guildId, expires, secret), 'utf8');
  const supplied = Buffer.from(suppliedSignature ?? '', 'utf8');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  return { guildId, expires };
}

export function commerceCsrfToken(guildId: string, expires: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`venombot-commerce-csrf:v1:${guildId}:${expires}`, 'utf8')
    .digest('hex');
}

export function verifyCommerceCsrf(guildId: string, expires: string, suppliedToken: string, secret: string): boolean {
  const expected = Buffer.from(commerceCsrfToken(guildId, expires, secret), 'utf8');
  const supplied = Buffer.from(suppliedToken, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function verifyCommercePortalToken(
  guildId: string,
  action: CommercePortalAction,
  suppliedToken: string,
  expires: string,
  secret: string,
): boolean {
  if (!guildId || !suppliedToken || !secret || !/^\d{10}$/.test(expires)) return false;
  const expiresAt = Number(expires);
  if (!Number.isSafeInteger(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) return false;
  const expected = Buffer.from(tokenFor(guildId, action, expires, secret), 'utf8');
  const supplied = Buffer.from(suppliedToken, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

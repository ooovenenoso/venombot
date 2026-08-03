import { describe, expect, it } from 'vitest';
import {
  buildCommerceDashboardUrl,
  buildCommercePortalUrl,
  commerceCsrfToken,
  createCommerceSession,
  verifyCommerceCsrf,
  verifyCommerceDashboardCapability,
  verifyCommercePortalToken,
  verifyCommerceSession,
} from '~/saas/commerce-link.js';

describe('commerce portal links', () => {
  const secret = 'unit-test-commerce-link-secret-with-enough-entropy';

  it('builds a guild-scoped return URL accepted by the verifier', () => {
    const url = new URL(buildCommercePortalUrl('https://venombot.example', 'return', '12345678901234567', secret));
    expect(url.pathname).toBe('/venom/commerce/return');
    expect(url.searchParams.get('guild')).toBe('12345678901234567');
    expect(verifyCommercePortalToken('12345678901234567', 'return', url.searchParams.get('token') ?? '', url.searchParams.get('expires') ?? '', secret)).toBe(true);
  });

  it('rejects a valid token when reused for a different guild or portal action', () => {
    const url = new URL(buildCommercePortalUrl('https://venombot.example', 'refresh', '12345678901234567', secret));
    const token = url.searchParams.get('token') ?? '';
    const expires = url.searchParams.get('expires') ?? '';
    expect(verifyCommercePortalToken('99999999999999999', 'refresh', token, expires, secret)).toBe(false);
    expect(verifyCommercePortalToken('12345678901234567', 'status', token, expires, secret)).toBe(false);
  });

  it('never places the master link secret in the URL', () => {
    const url = buildCommercePortalUrl('https://venombot.example', 'status', '12345678901234567', secret);
    expect(url).not.toContain(secret);
  });

  it('rejects an expired portal token', () => {
    const expired = String(Math.floor(Date.now() / 1000) - 1);
    expect(verifyCommercePortalToken('12345678901234567', 'status', '0'.repeat(64), expired, secret)).toBe(false);
  });

  it('keeps the dashboard capability in the fragment and out of query logs', () => {
    const url = new URL(buildCommerceDashboardUrl('https://venombot.example', '12345678901234567', secret));
    const fragment = new URLSearchParams(url.hash.slice(1));
    expect(url.pathname).toBe('/venom/connect/handoff');
    expect(url.search).toBe('');
    expect(fragment.get('guild')).toBe('12345678901234567');
    expect(fragment.get('nonce')).toMatch(/^[a-f0-9]{32}$/);
    expect(verifyCommerceDashboardCapability(
      fragment.get('guild') ?? '',
      fragment.get('expires') ?? '',
      fragment.get('nonce') ?? '',
      fragment.get('token') ?? '',
      secret,
    )).toBe(true);
    expect(verifyCommerceDashboardCapability(
      '99999999999999999',
      fragment.get('expires') ?? '',
      fragment.get('nonce') ?? '',
      fragment.get('token') ?? '',
      secret,
    )).toBe(false);
    expect(verifyCommerceDashboardCapability(
      fragment.get('guild') ?? '',
      fragment.get('expires') ?? '',
      '0'.repeat(32),
      fragment.get('token') ?? '',
      secret,
    )).toBe(false);
  });

  it('creates guild-scoped expiring sessions and CSRF tokens', () => {
    const expires = String(Math.floor(Date.now() / 1000) + 600);
    const session = createCommerceSession('12345678901234567', expires, secret);
    expect(verifyCommerceSession(session, secret)).toEqual({ guildId: '12345678901234567', expires });
    expect(verifyCommerceSession(session, `${secret}-wrong`)).toBeNull();
    const csrf = commerceCsrfToken('12345678901234567', expires, secret);
    expect(verifyCommerceCsrf('12345678901234567', expires, csrf, secret)).toBe(true);
    expect(verifyCommerceCsrf('99999999999999999', expires, csrf, secret)).toBe(false);
  });
});

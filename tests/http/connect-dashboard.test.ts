import { describe, expect, it } from 'vitest';
import { renderConnectDashboard } from '~/http/connect-portal.js';

const status = {
  stripeAccountId: 'acct_test_123',
  onboardingState: 'complete' as const,
  chargesEnabled: true,
  payoutsEnabled: true,
  detailsSubmitted: true,
  requirementsDisabledReason: null,
  defaultCurrency: 'usd',
  country: 'US',
  applicationFeeBps: 1000,
  email: 'owner@example.com',
  disconnectedAt: null,
  disconnectedReason: null,
};

describe('Connect web dashboard', () => {
  it('renders a fragment-to-cookie handoff without exposing form controls', () => {
    const html = renderConnectDashboard({ authenticated: false });
    expect(html).toContain("fetch('/venom/connect/session'");
    expect(html).toContain('location.hash.slice(1)');
    expect(html).toContain('private link VenomBot sent in Discord');
    expect(html).not.toContain('name="email"');
  });

  it('renders guild-scoped Connect controls and live readiness', () => {
    const html = renderConnectDashboard({
      authenticated: true,
      guildId: '123456789012345678',
      guildName: 'Main Server',
      status,
      csrfToken: 'csrf-test',
      sessionExpires: String(Math.floor(Date.now() / 1000) + 900),
    });
    expect(html).toContain('Main Server');
    expect(html).toContain('acct_test_123');
    expect(html).toContain('Charges and payouts online');
    expect(html).toContain('Commerce is ready');
    expect(html).not.toContain('name="email"');
    expect(html).toContain('action="/venom/connect/action"');
    expect(html).toContain('name="csrf" value="csrf-test"');
    expect(html).toContain('Type DISCONNECT to confirm');
    expect(html).not.toContain('/agentsupport-admin connect-start');
  });

  it('renders disconnected accounts as inactive with a reconnect action and reason', () => {
    const html = renderConnectDashboard({
      authenticated: true,
      guildId: '123456789012345678',
      guildName: 'Main Server',
      status: {
        ...status,
        onboardingState: 'disabled',
        chargesEnabled: false,
        payoutsEnabled: false,
        disconnectedAt: '2026-07-20T02:00:00.000Z',
        disconnectedReason: 'operator maintenance',
      },
      csrfToken: 'csrf-test',
      sessionExpires: String(Math.floor(Date.now() / 1000) + 900),
    });
    expect(html).toContain('Reconnect your Stripe account');
    expect(html).toContain('Reconnect with Stripe');
    expect(html).toContain('operator maintenance');
    expect(html).toContain('Disconnected by operator');
    expect(html).not.toContain('Charges and payouts online');
    expect(html).toContain('type="hidden" name="country" value="US"');
    expect(html).toContain('United States (US)');
    expect(html).toContain('Puerto Rico businesses use US');
    expect(html).not.toContain('<select name="country"');
    expect(html).not.toContain('value="CA"');
  });

  it('escapes tenant-controlled guild and Stripe text', () => {
    const html = renderConnectDashboard({
      authenticated: true,
      guildId: '123456789012345678',
      guildName: '<img src=x onerror=alert(1)>',
      status: {
        ...status,
        onboardingState: 'restricted',
        chargesEnabled: false,
        payoutsEnabled: false,
        requirementsDisabledReason: '\"><script>alert(1)</script>',
      },
      csrfToken: 'csrf-test',
      sessionExpires: String(Math.floor(Date.now() / 1000) + 900),
    });
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;img src=x');
  });
});

import { describe, expect, it } from 'vitest';
import { redactSecrets } from '~/logger.js';

describe('central VenomBot log redaction', () => {
  it('redacts Discord webhooks, Stripe keys, authorization headers and password fields recursively', () => {
    const stripeKey = ['sk', 'live', 'abcdefghijklmnopqrstuvwxyz'].join('_');
    const webhookUrl = ['https://discord.com/api/webhooks/123456', 'token-value-long-enough'].join('/');
    const webhookV10Url = ['https://discord.com/api/v10/webhooks/123456', 'token-v10-long-enough'].join('/');
    const bearer = ['Bearer', 'abcdefghijklmnop'].join(' ');
    const input = {
      password: 'rcon-secret',
      authorization: 'Bearer private-token',
      nested: {
        stripe: stripeKey,
        webhookUrl,
        webhookV10: webhookV10Url,
        safe: 'tenant-123',
      },
      message: `failed request Authorization: ${bearer}`,
    };
    const output = redactSecrets(input) as any;
    expect(output.password).toBe('[REDACTED]');
    expect(output.authorization).toBe('[REDACTED]');
    expect(output.nested.stripe).toBe('[REDACTED]');
    expect(output.nested.webhookUrl).toBe('[REDACTED]');
    expect(output.nested.webhookV10).toBe('[REDACTED]');
    expect(output.nested.safe).toBe('tenant-123');
    expect(output.message).not.toContain('abcdefghijklmnop');
  });
});

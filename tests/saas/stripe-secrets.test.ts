import { chmodSync, rmSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { loadVenomStripeSecrets } from '~/saas/stripe-secrets.js';

const secretPath = '/tmp/venom-stripe-secret-test';
const webhookPath = '/tmp/venom-stripe-webhook-test';

afterEach(() => {
  rmSync(secretPath, { force: true });
  rmSync(webhookPath, { force: true });
});

describe('VenomBot Stripe secret-file boundary', () => {
  it('loads valid-shaped secrets only from private files', () => {
    writeFileSync(secretPath, 'sk_' + 'test_' + 'notarealkey1234567890\n', { mode: 0o600 });
    writeFileSync(webhookPath, 'whsec_' + 'notarealsigningsecret1234567890\n', { mode: 0o600 });
    const result = loadVenomStripeSecrets({ secretFile: secretPath, webhookSecretFile: webhookPath });
    expect(result.secretKey).toContain('notarealkey');
    expect(result.webhookSecret).toContain('notarealsigningsecret');
  });

  it('accepts service-group-readable 0640 secret files', () => {
    writeFileSync(secretPath, 'sk_' + 'test_' + 'notarealkey1234567890\n', { mode: 0o640 });
    writeFileSync(webhookPath, 'whsec_' + 'notarealsigningsecret1234567890\n', { mode: 0o640 });
    expect(loadVenomStripeSecrets({ secretFile: secretPath, webhookSecretFile: webhookPath }).webhookSecret)
      .toContain('notarealsigningsecret');
  });

  it('rejects world-readable secret files', () => {
    writeFileSync(secretPath, 'sk_' + 'test_' + 'notarealkey1234567890\n', { mode: 0o600 });
    chmodSync(secretPath, 0o644);
    expect(() => loadVenomStripeSecrets({ secretFile: secretPath })).toThrow(/permissions are too broad/);
  });

  it('rejects publishable keys and malformed values', () => {
    writeFileSync(secretPath, 'pk_' + 'live_' + 'notarealkey1234567890\n', { mode: 0o600 });
    expect(() => loadVenomStripeSecrets({ secretFile: secretPath })).toThrow(/valid secret-key shape/);
  });
});

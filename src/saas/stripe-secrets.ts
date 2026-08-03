import { readFileSync, statSync } from 'node:fs';

export type VenomStripeSecrets = {
  secretKey: string;
  webhookSecret: string | null;
};

function readPrivateSecret(path: string, kind: string): string {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error(`${kind} path is not a regular file.`);
  if ((stat.mode & 0o037) !== 0) {
    throw new Error(`${kind} file permissions are too broad; expected 600 or group-readable 640.`);
  }
  const value = readFileSync(path, 'utf8').trim();
  if (!value) throw new Error(`${kind} file is empty.`);
  return value;
}

export function loadVenomStripeSecrets(input: {
  secretFile: string;
  webhookSecretFile?: string | null;
}): VenomStripeSecrets {
  const secretKey = readPrivateSecret(input.secretFile, 'Stripe secret');
  if (!/^sk_(?:live|test)_[A-Za-z0-9]+$/.test(secretKey)) {
    throw new Error('Stripe secret file does not contain a valid secret-key shape.');
  }
  let webhookSecret: string | null = null;
  if (input.webhookSecretFile) {
    webhookSecret = readPrivateSecret(input.webhookSecretFile, 'Stripe webhook secret');
    if (!/^whsec_[A-Za-z0-9]+$/.test(webhookSecret)) {
      throw new Error('Stripe webhook secret file does not contain a valid signing-secret shape.');
    }
  }
  return { secretKey, webhookSecret };
}

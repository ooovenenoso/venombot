import 'dotenv/config';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadEnv } from '../src/env.js';
import { closeDatabase, getDatabase, initDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { updateVenomPlatformConfig } from '../src/db/repositories/venom-saas.js';
import { getLogger } from '../src/logger.js';
import { VenomBillingService } from '../src/saas/billing-service.js';
import { VenomStripeClient } from '../src/saas/stripe-client.js';
import { loadVenomStripeSecrets } from '../src/saas/stripe-secrets.js';

const ENABLED_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
  'invoice.payment_action_required',
] as const;

async function main(): Promise<void> {
  const env = loadEnv();
  if (!env.VENOM_PUBLIC_BASE_URL) throw new Error('VENOM_PUBLIC_BASE_URL is required.');
  const webhookSecretFile = env.VENOM_STRIPE_WEBHOOK_SECRET_FILE
    ?? '/etc/venombot/secure/venombot_stripe_webhook_secret';
  const webhookUrl = `${env.VENOM_PUBLIC_BASE_URL.replace(/\/$/, '')}/venom/billing/webhook`;
  const credentials = loadVenomStripeSecrets({ secretFile: env.VENOM_STRIPE_SECRET_FILE });
  const log = getLogger().child({ scope: 'venom-stripe-bootstrap' });

  initDatabase(env.DB_PATH);
  runMigrations(getDatabase());
  updateVenomPlatformConfig({
    monthlyPriceCents: env.VENOM_MONTHLY_PRICE_CENTS,
    currency: env.VENOM_CURRENCY,
    trialDays: env.VENOM_TRIAL_DAYS,
    graceDays: env.VENOM_GRACE_DAYS,
    stripeProductId: env.VENOM_STRIPE_PRODUCT_ID,
    stripePriceId: env.VENOM_STRIPE_PRICE_ID,
  });

  const client = new VenomStripeClient({
    apiBase: env.VENOM_STRIPE_API_BASE,
    credentials,
    logger: log,
  });
  const service = new VenomBillingService(client, {
    monthlyPriceCents: env.VENOM_MONTHLY_PRICE_CENTS,
    currency: env.VENOM_CURRENCY,
    trialDays: env.VENOM_TRIAL_DAYS,
    graceDays: env.VENOM_GRACE_DAYS,
    publicBaseUrl: env.VENOM_PUBLIC_BASE_URL,
    configuredProductId: env.VENOM_STRIPE_PRODUCT_ID,
    configuredPriceId: env.VENOM_STRIPE_PRICE_ID,
    pollIntervalMs: env.VENOM_BILLING_POLL_MS,
  }, log);
  const platform = await service.ensurePlatformCatalog();

  const matching = (await client.listWebhookEndpoints()).filter((endpoint) => endpoint.url === webhookUrl);
  let webhookEndpointId: string;
  if (matching.length === 1 && existsSync(webhookSecretFile)) {
    loadVenomStripeSecrets({ secretFile: env.VENOM_STRIPE_SECRET_FILE, webhookSecretFile });
    webhookEndpointId = matching[0].id;
  } else {
    for (const endpoint of matching) await client.deleteWebhookEndpoint(endpoint.id);
    const created = await client.createWebhookEndpoint(webhookUrl, [...ENABLED_EVENTS]);
    mkdirSync(dirname(webhookSecretFile), { recursive: true, mode: 0o700 });
    chmodSync(dirname(webhookSecretFile), 0o700);
    writeFileSync(webhookSecretFile, `${created.secret}\n`, { encoding: 'utf8', mode: 0o600 });
    chmodSync(webhookSecretFile, 0o600);
    webhookEndpointId = created.id;
  }

  console.log(JSON.stringify({
    accountId: platform.stripeAccountId,
    livemode: platform.stripeLivemode,
    productId: platform.stripeProductId,
    priceId: platform.stripePriceId,
    portalConfigurationId: platform.stripePortalConfigurationId,
    monthlyPriceCents: platform.monthlyPriceCents,
    currency: platform.currency,
    trialDays: platform.trialDays,
    graceDays: platform.graceDays,
    webhookEndpointId,
    webhookUrl,
    webhookSecretStored: true,
  }));
}

main()
  .finally(() => closeDatabase())
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });

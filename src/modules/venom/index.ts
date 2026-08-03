import { Events } from 'discord.js';
import type { ModuleContext } from '../index.js';
import { loadEnv } from '../../env.js';
import { updateVenomPlatformConfig, getVenomSubscription } from '../../db/repositories/venom-saas.js';
import { getVenomControlCenter } from '../../db/repositories/venom-control.js';
import { VenomBillingService } from '../../saas/billing-service.js';
import { VenomStripeClient } from '../../saas/stripe-client.js';
import { loadVenomStripeSecrets } from '../../saas/stripe-secrets.js';
import { handleVenomCommand, venomCommandData } from './command.js';
import { VenomOnboardingService } from '../../saas/onboarding.js';
import { handleVenomOnboardingServerModal, VENOM_ONBOARDING_MODAL_PREFIX } from './onboarding-modal.js';
import { ensureVenomControlCenter, handleVenomControlButton } from './control-center.js';
import { handleVenomManagementButton } from './management.js';

let billingService: VenomBillingService | null = null;
let onboardingService: VenomOnboardingService | null = null;

export function getVenomBillingService(): VenomBillingService | null {
  return billingService;
}

export async function register(ctx: ModuleContext): Promise<void> {
  const env = loadEnv();
  updateVenomPlatformConfig({
    monthlyPriceCents: env.VENOM_MONTHLY_PRICE_CENTS,
    currency: env.VENOM_CURRENCY,
    trialDays: env.VENOM_TRIAL_DAYS,
    graceDays: env.VENOM_GRACE_DAYS,
    stripeProductId: env.VENOM_STRIPE_PRODUCT_ID,
    stripePriceId: env.VENOM_STRIPE_PRICE_ID,
  });

  try {
    const credentials = loadVenomStripeSecrets({
      secretFile: env.VENOM_STRIPE_SECRET_FILE,
      webhookSecretFile: env.VENOM_STRIPE_WEBHOOK_SECRET_FILE,
    });
    const client = new VenomStripeClient({
      apiBase: env.VENOM_STRIPE_API_BASE,
      credentials,
      logger: ctx.log,
    });
    billingService = new VenomBillingService(client, {
      monthlyPriceCents: env.VENOM_MONTHLY_PRICE_CENTS,
      currency: env.VENOM_CURRENCY,
      trialDays: env.VENOM_TRIAL_DAYS,
      graceDays: env.VENOM_GRACE_DAYS,
      publicBaseUrl: env.VENOM_PUBLIC_BASE_URL,
      configuredProductId: env.VENOM_STRIPE_PRODUCT_ID,
      configuredPriceId: env.VENOM_STRIPE_PRICE_ID,
      pollIntervalMs: env.VENOM_BILLING_POLL_MS,
    }, ctx.log);
    const platform = await billingService.ensurePlatformCatalog();
    try {
      onboardingService = new VenomOnboardingService({
        billing: billingService,
        client: ctx.client,
        signingKeyFile: env.VENOM_ONBOARDING_SIGNING_KEY_FILE,
        encryptionKeyFile: env.VENOM_ONBOARDING_ENCRYPTION_KEY_FILE,
        rconMasterKeyFile: env.VENOM_RCON_MASTER_KEY_FILE,
        ttlMinutes: env.VENOM_ONBOARDING_TTL_MINUTES,
        rconVerifyTimeoutMs: env.VENOM_RCON_VERIFY_TIMEOUT_MS,
      });
      billingService.setAccessActivatedHandler(async (guildId) => {
        const completed = await onboardingService!.handleMembershipActivated(guildId);
        const guild = ctx.client.guilds.cache.get(guildId) ?? await ctx.client.guilds.fetch(guildId);
        await ensureVenomControlCenter(guild);
        return completed;
      });
      const recovery = await onboardingService.recover();
      ctx.log.info(recovery, 'VenomBot secure onboarding initialized and recovered');
    } catch (error) {
      onboardingService = null;
      billingService.setAccessActivatedHandler(null);
      ctx.log.warn({ err: error instanceof Error ? error.message : String(error) },
        'VenomBot secure onboarding is unavailable; billing reconciliation remains active');
    }
    billingService.start();
    ctx.log.info({
      stripeMode: platform.stripeLivemode ? 'live' : 'test',
      priceCents: platform.monthlyPriceCents,
      currency: platform.currency,
      trialDays: platform.trialDays,
      graceDays: platform.graceDays,
      publicBaseConfigured: Boolean(env.VENOM_PUBLIC_BASE_URL),
    }, 'VenomBot platform billing initialized');
  } catch (error) {
    billingService = null;
    ctx.log.warn({ err: error instanceof Error ? error.message : String(error) },
      'VenomBot Stripe Billing is unavailable; status and internal access remain available');
  }

  ctx.addCommand('venom', venomCommandData, (interaction) => handleVenomCommand(interaction, billingService, onboardingService));
  ctx.addModal(VENOM_ONBOARDING_MODAL_PREFIX, (interaction) => handleVenomOnboardingServerModal(interaction, onboardingService));
  ctx.addComponent('venom-control', (interaction) => handleVenomControlButton(interaction as any, billingService));
  ctx.addComponent('venom-manage', (interaction) => handleVenomManagementButton(interaction as any));
  let controlCenterRepairRunning = false;
  const repairControlCenters = async (): Promise<void> => {
    if (controlCenterRepairRunning) return;
    controlCenterRepairRunning = true;
    try {
      for (const guild of ctx.client.guilds.cache.values()) {
        const membership = getVenomSubscription(guild.id);
        const existingControlCenter = getVenomControlCenter(guild.id);
        if (membership && (['internal', 'active', 'trialing'].includes(membership.membershipStatus) || existingControlCenter)) {
          await ensureVenomControlCenter(guild).catch((error) =>
            ctx.log.warn({ guildId: guild.id, err: error instanceof Error ? error.message : String(error) }, 'VenomBot Control Center repair failed'));
        }
      }
    } finally {
      controlCenterRepairRunning = false;
    }
  };
  if (ctx.client.isReady()) await repairControlCenters();
  else ctx.client.once(Events.ClientReady, () => { void repairControlCenters(); });
  const controlCenterRepairTimer = setInterval(() => { void repairControlCenters(); }, env.VENOM_CONTROL_CENTER_REPAIR_INTERVAL_MS);
  controlCenterRepairTimer.unref();
  ctx.log.info('VenomBot SaaS module registered');
}

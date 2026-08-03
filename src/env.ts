import 'dotenv/config';
import { z } from 'zod';
import { BRAND } from './brand.js';

const discordId = z
  .string()
  .regex(/^\d{17,20}$/, 'must be a Discord snowflake (17-20 digits)');

export const envSchema = z.object({
  DISCORD_TOKEN: z.string().min(1, 'DISCORD_TOKEN is required'),
  DISCORD_CLIENT_ID: discordId.optional(),
  HOME_GUILD_ID: discordId,
  DISCORD_COMMAND_SCOPE: z.enum(['guild', 'staged', 'global', 'both']).default('guild'),

  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('info'),
  DATA_DIR: z.string().default('./data'),
  DB_PATH: z.string().optional(),

  RCE_RECONNECT_ENABLED: z.coerce.boolean().default(true),
  RCE_RECONNECT_INTERVAL_MS: z.coerce.number().int().positive().default(5000),
  RCE_MAX_RECONNECT_ATTEMPTS: z.coerce.number().int().default(-1),

  BRAND_NAME: z.string().default(BRAND.name),
  VENOM_SUPPORT_EMAIL: z.string().email().default('support@example.com'),

  VENOM_ENTITLEMENT_MODE: z.enum(['off', 'observe', 'enforce']).default('observe'),
  VENOM_PLATFORM_OWNER_IDS: z.string().default('').transform((value, ctx) => {
    const ids = [...new Set(value.split(',').map((id) => id.trim()).filter(Boolean))];
    const invalid = ids.find((id) => !/^\d{17,20}$/.test(id));
    if (invalid) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `invalid Discord user id: ${invalid}` });
      return z.NEVER;
    }
    return ids;
  }),
  VENOM_INTERNAL_GUILD_IDS: z
    .string()
    .default('')
    .transform((value, ctx) => {
      const ids = [...new Set(value.split(',').map((id) => id.trim()).filter(Boolean))];
      const invalid = ids.find((id) => !/^\d{17,20}$/.test(id));
      if (invalid) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `invalid Discord guild id: ${invalid}` });
        return z.NEVER;
      }
      return ids;
    }),
  VENOM_MONTHLY_PRICE_CENTS: z.coerce.number().int().min(50).default(1500),
  VENOM_CURRENCY: z.string().regex(/^[a-zA-Z]{3}$/).default('usd').transform((v) => v.toLowerCase()),
  VENOM_TRIAL_DAYS: z.coerce.number().int().min(0).max(365).default(7),
  VENOM_GRACE_DAYS: z.coerce.number().int().min(0).max(90).default(0),
  VENOM_STRIPE_SECRET_FILE: z.string().default('/etc/venombot/secure/venombot_stripe_key'),
  VENOM_STRIPE_WEBHOOK_SECRET_FILE: z.string().optional(),
  VENOM_STRIPE_CONNECT_WEBHOOK_SECRET_FILE: z.string().optional(),
  VENOM_STRIPE_API_BASE: z.string().url().default('https://api.stripe.com/v1'),
  VENOM_STRIPE_PRODUCT_ID: z.string().regex(/^prod_[A-Za-z0-9]+$/).optional(),
  VENOM_STRIPE_PRICE_ID: z.string().regex(/^price_[A-Za-z0-9]+$/).optional(),
  VENOM_PUBLIC_BASE_URL: z.union([z.literal(''), z.string().url()]).default(''),
  VENOM_AGENT_COMMERCE_USE_CONNECT: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  VENOM_AGENT_COMMERCE_REJECT_ON_NO_CONNECT: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  VENOM_COMMERCE_LINK_SECRET: z.string().min(32).optional(),
  VENOM_BILLING_POLL_MS: z.coerce.number().int().min(10_000).default(30_000),
  VENOM_CONTROL_CENTER_REPAIR_INTERVAL_MS: z.coerce.number().int().min(60_000).default(300_000),
  VENOM_ONBOARDING_SIGNING_KEY_FILE: z.string().default('/etc/venombot/secure/venombot_onboarding_signing_key'),
  VENOM_ONBOARDING_ENCRYPTION_KEY_FILE: z.string().default('/etc/venombot/secure/venombot_onboarding_encryption_key'),
  VENOM_RCON_MASTER_KEY_FILE: z.string().default('/etc/venombot/secure/venombot_rcon_master_key'),
  VENOM_RCON_KEY_VERSION: z.coerce.number().int().min(1).default(1),
  VENOM_RCON_PREVIOUS_KEY_FILE: z.string().optional(),
  VENOM_RCON_PREVIOUS_KEY_VERSION: z.coerce.number().int().min(1).optional(),
  VENOM_WEBHOOK_MASTER_KEY_FILE: z.string().default('/etc/venombot/secure/venombot_webhook_master_key'),
  VENOM_WEBHOOK_KEY_VERSION: z.coerce.number().int().min(1).default(1),
  VENOM_WEBHOOK_PREVIOUS_KEY_FILE: z.string().optional(),
  VENOM_WEBHOOK_PREVIOUS_KEY_VERSION: z.coerce.number().int().min(1).optional(),
  VENOM_ONBOARDING_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
  VENOM_RCON_VERIFY_TIMEOUT_MS: z.coerce.number().int().min(3_000).max(60_000).default(15_000),

  HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(7301),
  VENOM_HTTP_BODY_MAX_BYTES: z.coerce.number().int().min(1024).max(1_048_576).default(262_144),
  VENOM_HTTP_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(15_000),
  VENOM_HTTP_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).max(10_000).default(120),
  VENOM_TRUSTED_PROXY_ADDRESSES: z.string().default('127.0.0.1,::1').transform((value) =>
    new Set(value.split(',').map((item) => item.trim()).filter(Boolean))),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function loadEnv(): Env {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment:\n${issues}\n\nSee .env.example for the full list.`);
  }
  if (!parsed.data.DB_PATH) {
    parsed.data.DB_PATH = `${parsed.data.DATA_DIR}/rustbridge.sqlite`;
  }
  cached = parsed.data;
  return cached;
}

export function __resetEnvForTests(): void {
  cached = null;
}

export function __clearEnvCache(): void {
  cached = null;
}
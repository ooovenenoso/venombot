import { describe, it, beforeEach, expect } from 'vitest';
import { __resetEnvForTests, loadEnv } from '~/env.js';

const SETUP_KEYS = [
  'DISCORD_TOKEN', 'DISCORD_CLIENT_ID', 'HOME_GUILD_ID', 'DISCORD_COMMAND_SCOPE',
  'LOG_LEVEL', 'DATA_DIR', 'DB_PATH',
  'RCE_RECONNECT_ENABLED', 'RCE_RECONNECT_INTERVAL_MS', 'RCE_MAX_RECONNECT_ATTEMPTS',
  'BRAND_NAME', 'HEALTH_PORT',
  'VENOM_ENTITLEMENT_MODE', 'VENOM_INTERNAL_GUILD_IDS', 'VENOM_PLATFORM_OWNER_IDS',
  'VENOM_MONTHLY_PRICE_CENTS', 'VENOM_CURRENCY', 'VENOM_TRIAL_DAYS', 'VENOM_GRACE_DAYS',
  'VENOM_STRIPE_SECRET_FILE', 'VENOM_STRIPE_WEBHOOK_SECRET_FILE', 'VENOM_STRIPE_API_BASE',
  'VENOM_STRIPE_PRODUCT_ID', 'VENOM_STRIPE_PRICE_ID', 'VENOM_PUBLIC_BASE_URL', 'VENOM_BILLING_POLL_MS',
  'VENOM_ONBOARDING_SIGNING_KEY_FILE', 'VENOM_ONBOARDING_ENCRYPTION_KEY_FILE', 'VENOM_RCON_MASTER_KEY_FILE',
  'VENOM_ONBOARDING_TTL_MINUTES', 'VENOM_RCON_VERIFY_TIMEOUT_MS',
];

function clearEnv() {
  for (const k of SETUP_KEYS) delete process.env[k];
}

describe('env schema', () => {
  beforeEach(() => {
    clearEnv();
    __resetEnvForTests();
  });

  it('rejects missing DISCORD_TOKEN', () => {
    process.env.HOME_GUILD_ID = '123456789012345678';
    __resetEnvForTests();
    expect(() => loadEnv()).toThrow(/DISCORD_TOKEN/);
  });

  it('rejects non-numeric HOME_GUILD_ID', () => {
    process.env.DISCORD_TOKEN = 'test-token';
    process.env.HOME_GUILD_ID = 'abc';
    __resetEnvForTests();
    expect(() => loadEnv()).toThrow();
  });

  it('accepts minimal config and defaults DB_PATH', () => {
    process.env.DISCORD_TOKEN = 'test-token';
    process.env.HOME_GUILD_ID = '123456789012345678';
    __resetEnvForTests();
    const env = loadEnv();
    expect(env.DISCORD_TOKEN).toBe('test-token');
    expect(env.HOME_GUILD_ID).toBe('123456789012345678');
    expect(env.DISCORD_COMMAND_SCOPE).toBe('guild');
    expect(env.DB_PATH).toBe('./data/rustbridge.sqlite');
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.VENOM_ENTITLEMENT_MODE).toBe('observe');
    expect(env.VENOM_PLATFORM_OWNER_IDS).toEqual([]);
    expect(env.VENOM_CONTROL_CENTER_REPAIR_INTERVAL_MS).toBe(300_000);
    expect(env.VENOM_INTERNAL_GUILD_IDS).toEqual([]);
    expect(env.VENOM_MONTHLY_PRICE_CENTS).toBe(1500);
    expect(env.VENOM_CURRENCY).toBe('usd');
    expect(env.VENOM_TRIAL_DAYS).toBe(7);
    expect(env.VENOM_GRACE_DAYS).toBe(0);
    expect(env.VENOM_PUBLIC_BASE_URL).toBe('');
    expect(env.VENOM_BILLING_POLL_MS).toBe(30_000);
    expect(env.VENOM_ONBOARDING_TTL_MINUTES).toBe(30);
    expect(env.VENOM_RCON_VERIFY_TIMEOUT_MS).toBe(15_000);
  });

  it('parses and deduplicates configured internal guild IDs', () => {
    process.env.DISCORD_TOKEN = 'test-token';
    process.env.HOME_GUILD_ID = '123456789012345678';
    process.env.VENOM_INTERNAL_GUILD_IDS = '123456789012345678, 999999999999999999,123456789012345678';
    __resetEnvForTests();
    expect(loadEnv().VENOM_INTERNAL_GUILD_IDS).toEqual([
      '123456789012345678',
      '999999999999999999',
    ]);
  });

  it('accepts staged command registration for safe global onboarding', () => {
    process.env.DISCORD_TOKEN = 'test-token';
    process.env.HOME_GUILD_ID = '123456789012345678';
    process.env.DISCORD_COMMAND_SCOPE = 'staged';
    __resetEnvForTests();
    expect(loadEnv().DISCORD_COMMAND_SCOPE).toBe('staged');
  });

  it('rejects an invalid internal guild ID or entitlement mode', () => {
    process.env.DISCORD_TOKEN = 'test-token';
    process.env.HOME_GUILD_ID = '123456789012345678';
    process.env.VENOM_INTERNAL_GUILD_IDS = 'not-a-guild';
    __resetEnvForTests();
    expect(() => loadEnv()).toThrow(/invalid Discord guild id/);

    process.env.VENOM_INTERNAL_GUILD_IDS = '123456789012345678';
    process.env.VENOM_ENTITLEMENT_MODE = 'unsafe-bypass';
    __resetEnvForTests();
    expect(() => loadEnv()).toThrow(/VENOM_ENTITLEMENT_MODE/);
  });
});
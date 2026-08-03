import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { getVenomSubscription } from '~/db/repositories/venom-saas.js';
import { __resetEnvForTests } from '~/env.js';
import { onGuildCreate } from '~/handlers/guild-create.js';
import { existsSync, unlinkSync } from 'node:fs';

const ensureBridgeLayout = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock('~/discord/auto-config.js', () => ({ ensureBridgeLayout }));

const TEST_DB = '/tmp/rb-venom-guild-create-test.sqlite';
const INTERNAL_GUILD = '123456789012345678';

function setEnv(mode: 'observe' | 'enforce'): void {
  process.env.DISCORD_TOKEN = 'test-token';
  process.env.HOME_GUILD_ID = INTERNAL_GUILD;
  process.env.VENOM_INTERNAL_GUILD_IDS = INTERNAL_GUILD;
  process.env.VENOM_ENTITLEMENT_MODE = mode;
  __resetEnvForTests();
}

beforeEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) {
    const path = `${TEST_DB}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
  runMigrations(initDatabase(TEST_DB));
  ensureBridgeLayout.mockClear();
  setEnv('enforce');
});

afterEach(() => {
  closeDatabase();
  __resetEnvForTests();
});

describe('VenomBot guild onboarding gate', () => {
  it('records an unauthorized guild as pending without provisioning channels', async () => {
    const guild = { id: '999999999999999999', name: 'Pending Customer' } as any;
    await onGuildCreate(guild);

    expect(getDatabase().prepare('SELECT display_name FROM tenants WHERE guild_id=?').get(guild.id)).toEqual({
      display_name: 'Pending Customer',
    });
    expect(getVenomSubscription(guild.id)?.membershipStatus).toBe('pending');
    expect(ensureBridgeLayout).not.toHaveBeenCalled();
  });

  it('promotes Example Internal Guild to internal and provisions normally', async () => {
    const guild = { id: INTERNAL_GUILD, name: 'Example Internal Guild' } as any;
    await onGuildCreate(guild);

    const subscription = getVenomSubscription(INTERNAL_GUILD)!;
    expect(subscription.membershipStatus).toBe('internal');
    expect(subscription.billingRequired).toBe(false);
    expect(subscription.unlimitedSlots).toBe(true);
    expect(ensureBridgeLayout).toHaveBeenCalledWith(guild);
  });

  it('keeps legacy provisioning behavior in observation mode while reporting pending state', async () => {
    setEnv('observe');
    const guild = { id: '888888888888888888', name: 'Observed Customer' } as any;
    await onGuildCreate(guild);

    expect(getVenomSubscription(guild.id)?.membershipStatus).toBe('pending');
    expect(ensureBridgeLayout).toHaveBeenCalledWith(guild);
  });
});

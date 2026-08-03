import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { ensurePendingVenomSubscription } from '~/db/repositories/venom-saas.js';
import { __resetEnvForTests } from '~/env.js';
import { rce, VenomRceAccessDeniedError } from '~/rce/bridge.js';
import { existsSync, unlinkSync } from 'node:fs';

const TEST_DB = '/tmp/rb-venom-rce-gate-test.sqlite';

beforeEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  const db = initDatabase(TEST_DB);
  runMigrations(db);
  db.prepare("INSERT INTO tenants(guild_id,display_name) VALUES('999999999999999999','Pending')").run();
  ensurePendingVenomSubscription('999999999999999999');
  process.env.DISCORD_TOKEN = 'test-token';
  process.env.HOME_GUILD_ID = '123456789012345678';
  process.env.VENOM_INTERNAL_GUILD_IDS = '123456789012345678';
  process.env.VENOM_ENTITLEMENT_MODE = 'enforce';
  __resetEnvForTests();
});

afterEach(() => {
  rce.destroy();
  closeDatabase();
  __resetEnvForTests();
});

describe('RCE bridge SaaS last-line gate', () => {
  it('rejects commands before initializing or contacting RCE for a pending guild', async () => {
    await expect(rce.sendCommand('999999999999999999', 's1', 'serverinfo')).rejects.toBeInstanceOf(
      VenomRceAccessDeniedError,
    );
    expect(rce.getManager()).toBeNull();
  });

  it('keeps disconnect available even when membership is denied', async () => {
    await expect(rce.disconnect('999999999999999999', 's1')).resolves.toBeUndefined();
  });
});

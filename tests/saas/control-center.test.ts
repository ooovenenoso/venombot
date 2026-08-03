import { existsSync, unlinkSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('~/discord/auto-config.js', () => ({
  ensureBridgeLayout: vi.fn().mockResolvedValue({ adminHubId: 'admin-channel' }),
}));

import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { ensurePendingVenomSubscription, updateVenomPlatformConfig } from '~/db/repositories/venom-saas.js';
import { getVenomControlCenter } from '~/db/repositories/venom-control.js';
import { ensureVenomControlCenter, parseVenomServerPage } from '~/modules/venom/control-center.js';

const DB = '/tmp/venom-control-center-test.sqlite';
const GUILD = '999999999999999996';

beforeEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${DB}${suffix}`)) unlinkSync(`${DB}${suffix}`);
  runMigrations(initDatabase(DB));
  getDatabase().prepare('INSERT INTO tenants(guild_id,display_name) VALUES(?,?)').run(GUILD, 'Control Guild');
  ensurePendingVenomSubscription(GUILD);
  updateVenomPlatformConfig({ monthlyPriceCents: 1500, currency: 'usd', trialDays: 7, graceDays: 0 });
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${DB}${suffix}`)) unlinkSync(`${DB}${suffix}`);
});

describe('persistent VenomBot Control Center', () => {
  it('rejects forged or cross-tenant server pagination IDs', () => {
    const valid = `venom-control:servers-page:2:${GUILD}:907231041167716352`;
    expect(parseVenomServerPage(valid, GUILD, '907231041167716352')).toBe(2);
    expect(parseVenomServerPage(valid, '111111111111111111', '907231041167716352')).toBeNull();
    expect(parseVenomServerPage(valid, GUILD, '222222222222222222')).toBeNull();
    expect(parseVenomServerPage(`venom-control:servers-page:-1:${GUILD}:907231041167716352`, GUILD, '907231041167716352')).toBeNull();
  });
  it('creates, edits and recreates the message when Discord deletes it', async () => {
    const edit = vi.fn().mockResolvedValue(undefined);
    let storedMessage: any = null;
    let sequence = 0;
    const channel = {
      id: 'admin-channel', isTextBased: () => true,
      messages: { fetch: vi.fn().mockImplementation(async () => storedMessage) },
      send: vi.fn().mockImplementation(async () => {
        sequence += 1;
        storedMessage = { id: `message-${sequence}`, edit };
        return storedMessage;
      }),
    };
    const guild = { id: GUILD, channels: { fetch: vi.fn().mockResolvedValue(channel) } } as any;
    await ensureVenomControlCenter(guild);
    expect(getVenomControlCenter(GUILD)?.messageId).toBe('message-1');
    await ensureVenomControlCenter(guild);
    expect(edit).toHaveBeenCalled();
    expect(channel.send).toHaveBeenCalledTimes(1);
    storedMessage = null;
    await ensureVenomControlCenter(guild);
    expect(getVenomControlCenter(GUILD)?.messageId).toBe('message-2');
    expect(channel.send).toHaveBeenCalledTimes(2);
  });
});

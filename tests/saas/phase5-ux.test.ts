import { existsSync, unlinkSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { clearVenomControlCenter, getVenomControlCenter, upsertVenomControlCenter } from '~/db/repositories/venom-control.js';
import { ensurePendingVenomSubscription, updateVenomPlatformConfig, updateVenomSubscription, upsertVenomServerSlot } from '~/db/repositories/venom-saas.js';
import { buildVenomDiagnosticsEmbed, buildVenomServerPagination, buildVenomServersEmbed, buildVenomStatusEmbed } from '~/modules/venom/ui.js';

const DB = '/tmp/venom-phase5-ux-test.sqlite';
const GUILD = '999999999999999997';

beforeEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${DB}${suffix}`)) unlinkSync(`${DB}${suffix}`);
  runMigrations(initDatabase(DB));
  getDatabase().prepare('INSERT INTO tenants(guild_id,display_name) VALUES(?,?)').run(GUILD, 'UX Guild');
  ensurePendingVenomSubscription(GUILD);
  updateVenomSubscription(GUILD, { membershipStatus: 'active', paidQuantity: 1, stripeStatus: 'active' });
  updateVenomPlatformConfig({ monthlyPriceCents: 1500, currency: 'usd', trialDays: 7, graceDays: 0 });
  getDatabase().prepare('INSERT INTO servers(id,guild_id,label,host,port,password) VALUES(?,?,?,?,?,?)')
    .run('prod', GUILD, 'Production', '203.0.113.25', 28016, 'must-never-render');
  upsertVenomServerSlot(GUILD, 'prod', 'active');
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${DB}${suffix}`)) unlinkSync(`${DB}${suffix}`);
});

describe('Phase 5 VenomBot UX', () => {
  it('persists, updates and clears the Control Center pointer idempotently', () => {
    expect(getVenomControlCenter(GUILD)).toBeNull();
    upsertVenomControlCenter(GUILD, 'channel-1', 'message-1');
    expect(getVenomControlCenter(GUILD)).toMatchObject({ channelId: 'channel-1', messageId: 'message-1' });
    upsertVenomControlCenter(GUILD, 'channel-2', 'message-2');
    expect(getVenomControlCenter(GUILD)).toMatchObject({ channelId: 'channel-2', messageId: 'message-2', lastError: null });
    clearVenomControlCenter(GUILD);
    expect(getVenomControlCenter(GUILD)).toBeNull();
  });

  it('paginates large server inventories without cross-user component IDs', () => {
    const insert = getDatabase().prepare('INSERT INTO servers(id,guild_id,label,host,port,password) VALUES(?,?,?,?,?,?)');
    for (let i = 1; i <= 24; i += 1) {
      insert.run(`server-${String(i).padStart(2, '0')}`, GUILD, `Server ${String(i).padStart(2, '0')}`, '203.0.113.25', 28100 + i, 'encrypted:redacted');
    }
    const lastPage = buildVenomServersEmbed(GUILD, 2).toJSON();
    expect(lastPage.footer?.text).toBe('Page 3/3 · 25 gameservers');
    expect(lastPage.description).toContain('Server 20');
    const components = buildVenomServerPagination(GUILD, '907231041167716352', 2).map((row) => row.toJSON());
    const serialized = JSON.stringify(components);
    expect(serialized).toContain(`venom-control:servers-page:1:${GUILD}:907231041167716352`);
    expect(serialized).not.toContain('another-user');
  });

  it('renders membership, server inventory and diagnostics without exposing RCON passwords', () => {
    const guild = {
      id: GUILD,
      members: { me: { permissions: { has: () => true } } },
    } as any;
    const output = JSON.stringify([
      buildVenomStatusEmbed(GUILD).toJSON(),
      buildVenomServersEmbed(GUILD).toJSON(),
      buildVenomDiagnosticsEmbed(guild).toJSON(),
    ]);
    expect(output).toContain('VenomBot Control Center');
    expect(output).toContain('Production');
    expect(output).not.toContain('must-never-render');
  });
});

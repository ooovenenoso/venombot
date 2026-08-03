/**
 * Tests for the kits_rules + kits_redemptions repositories.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  insertKitRule,
  getKitRuleById,
  listKitRulesForServer,
  listKitRulesForGuild,
  getActiveKitRuleByTrigger,
  patchKitRule,
  deleteKitRule,
  setKitRuleEnabled,
  recordKitRedemption,
  getLastRedemptionForPlayer,
  cleanupRedemptions,
} from '~/db/repositories/kits.js';

const GUILD = '123456789012345678';
const TEST_DB = '/tmp/rb-kits-test.sqlite';

function freshDb(): void {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  getDatabase()
    .prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)')
    .run(GUILD, 'G');
}

describe('kits_rules repository', () => {
  beforeEach(freshDb);

  it('insertKitRule roundtrips via getKitRuleById', () => {
    const id = insertKitRule({
      guildId: GUILD,
      serverId: 'main',
      kitName: 'starter',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 60,
      requiresLink: true,
      onRedeemSay: '<color=green>OK</color>',
      onCooldownSay: '<color=red>wait</color>',
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    expect(id).toBeGreaterThan(0);
    const row = getKitRuleById(id);
    expect(row?.kitName).toBe('starter');
    expect(row?.triggerQuickchat).toBe('NEED_Food');
    expect(row?.cooldownMin).toBe(60);
    expect(row?.requiresLink).toBe(true);
    expect(row?.enabled).toBe(true);
    expect(row?.noticeChannel).toBe('LOCAL');
    expect(row?.onRedeemSay).toBe('<color=green>OK</color>');
  });

  it('CHECK constraint rejects cooldown_min <= 0', () => {
    expect(() =>
      insertKitRule({
        guildId: GUILD,
        serverId: 'main',
        kitName: 'x',
        triggerQuickchat: 'NEED_Food',
        cooldownMin: 0,
        requiresLink: true,
        onRedeemSay: null,
        onCooldownSay: null,
        noticeChannel: 'LOCAL',
        createdBy: 'u',
      }),
    ).toThrow();
  });

  it('UNIQUE constraint per (guild, server, trigger)', () => {
    insertKitRule({
      guildId: GUILD,
      serverId: 'main',
      kitName: 'a',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: true,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    expect(() =>
      insertKitRule({
        guildId: GUILD,
        serverId: 'main',
        kitName: 'b',
        triggerQuickchat: 'NEED_Food',
        cooldownMin: 10,
        requiresLink: true,
        onRedeemSay: null,
        onCooldownSay: null,
        noticeChannel: 'LOCAL',
        createdBy: 'u',
      }),
    ).toThrow();
  });

  it('listKitRulesForServer scopes to the right server', () => {
    insertKitRule({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'x',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: true,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    insertKitRule({
      guildId: GUILD,
      serverId: 'b',
      kitName: 'y',
      triggerQuickchat: 'NEED_Water',
      cooldownMin: 5,
      requiresLink: true,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    expect(listKitRulesForServer(GUILD, 'a')).toHaveLength(1);
    expect(listKitRulesForServer(GUILD, 'b')).toHaveLength(1);
    expect(listKitRulesForGuild(GUILD)).toHaveLength(2);
  });

  it('getActiveKitRuleByTrigger returns enabled row only', () => {
    const id = insertKitRule({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'x',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: true,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    expect(
      getActiveKitRuleByTrigger(GUILD, 'a', 'NEED_Food')?.id,
    ).toBe(id);
    setKitRuleEnabled(id, false);
    expect(getActiveKitRuleByTrigger(GUILD, 'a', 'NEED_Food')).toBeNull();
  });

  it('patchKitRule partial updates only the provided fields', () => {
    const id = insertKitRule({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'x',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: true,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    const updated = patchKitRule(id, { cooldownMin: 30 });
    expect(updated?.cooldownMin).toBe(30);
    expect(updated?.kitName).toBe('x');
  });

  it('deleteKitRule returns true on actual delete', () => {
    const id = insertKitRule({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'x',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: true,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    expect(deleteKitRule(id)).toBe(true);
    expect(getKitRuleById(id)).toBeNull();
  });

  it('deleteKitRule cascades to kits_redemptions', () => {
    const id = insertKitRule({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'x',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: true,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    recordKitRedemption(id, GUILD, 'a', 'player-x', 1000);
    expect(
      getDatabase()
        .prepare('SELECT COUNT(*) AS n FROM kits_redemptions WHERE rule_id=?')
        .get(id),
    ).toMatchObject({ n: 1 });
    deleteKitRule(id);
    expect(
      getDatabase()
        .prepare('SELECT COUNT(*) AS n FROM kits_redemptions WHERE rule_id=?')
        .get(id),
    ).toMatchObject({ n: 0 });
  });
});

describe('kits_redemptions repository', () => {
  let ruleId: number;
  beforeEach(() => {
    freshDb();
    ruleId = insertKitRule({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'x',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: true,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
  });

  it('getLastRedemptionForPlayer returns the most recent redemption', () => {
    recordKitRedemption(ruleId, GUILD, 'a', 'p', 100);
    recordKitRedemption(ruleId, GUILD, 'a', 'p', 200);
    recordKitRedemption(ruleId, GUILD, 'a', 'p', 300);
    expect(getLastRedemptionForPlayer(ruleId, 'p')).toEqual({
      redeemedAt: 300,
    });
  });

  it('getLastRedemptionForPlayer returns null on a fresh player', () => {
    expect(getLastRedemptionForPlayer(ruleId, 'p')).toBeNull();
  });

  it('cleanupRedemptions drops only old rows', () => {
    recordKitRedemption(ruleId, GUILD, 'a', 'p', 100);
    recordKitRedemption(ruleId, GUILD, 'a', 'p', 200);
    recordKitRedemption(ruleId, GUILD, 'a', 'p', 300);
    const removed = cleanupRedemptions(ruleId, 250);
    expect(removed).toBe(2);
    expect(getLastRedemptionForPlayer(ruleId, 'p')).toEqual({
      redeemedAt: 300,
    });
  });
});

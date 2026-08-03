/**
 * Tests for the kits trigger: evaluateEvent + handleQuickChatEvent.
 *
 * We mock both the rce bridge (so the kits module's subscribe
 * wiring doesn't try to connect a real gameserver) and the
 * command queue, then drive `evaluateEvent` / `handleQuickChatEvent`
 * directly. The hot-path the trigger takes:
 *
 *   no_rule → silent
 *   disabled → silent
 *   unlinked → enqueue say → 'you need to link'
 *   cooldown → enqueue say → on_cooldown_say or default
 *   redeemed → enqueue kit givetoplayer + on_redeem_say
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';

const sent: Array<{ guildId: string; serverId: string; cmd: string }> = [];

vi.mock('~/rce/bridge.js', () => ({
  rce: {
    sendCommand: async (guildId: string, serverId: string, cmd: string) => {
      sent.push({ guildId, serverId, cmd });
      return 'ok';
    },
  },
}));

import { insertKitRule as insertKitRuleRep } from '~/db/repositories/kits.js';
import { evaluateEvent, handleQuickChatEvent, type QuickChatEvent } from '~/modules/kits/trigger.js';
import {
  __resetCommandQueueForTests,
  __setMinGapForTests,
  __waitForDrain,
} from '~/modules/command-queue.js';

const GUILD = '123456789012345678';
const TEST_DB = '/tmp/rb-kits-trigger-test.sqlite';

function freshDb(): void {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  getDatabase()
    .prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)')
    .run(GUILD, 'G');
}

function mkEvent(
  msg: string,
  ign: string,
  channel: 'TEAM' | 'SERVER' | 'LOCAL' = 'SERVER',
): QuickChatEvent {
  return {
    type: channel,
    message: msg,
    player: { ign },
    receivedAt: 0,
  };
}

const noopLog = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
  trace: () => undefined,
  fatal: () => undefined,
  child: () => noopLog,
  level: 'silent',
} as unknown as import('pino').Logger;

beforeEach(() => {
  freshDb();
  __resetCommandQueueForTests();
  __setMinGapForTests(0);
  sent.length = 0;
});

describe('kits.evaluateEvent', () => {
  it('returns no_rule when there is no matching kit rule', () => {
    expect(
      evaluateEvent(mkEvent('NEED_Food', 'A'), {
        guildId: GUILD,
        serverId: 'a',
        now: () => 0,
      }),
    ).toEqual({ kind: 'no_rule' });
  });

  it('returns disabled when the rule is disabled', () => {
    const id = insertKitRuleRep({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'starter',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: false,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    getDatabase()
      .prepare('UPDATE kits_rules SET enabled = 0 WHERE id = ?')
      .run(id);
    const ev = mkEvent('NEED_Food', 'A');
    const out = evaluateEvent(ev, {
      guildId: GUILD,
      serverId: 'a',
      now: () => 0,
    });
    expect(out.kind).toBe('disabled');
  });

  it('returns unlinked when requires_link=true and player not linked', () => {
    insertKitRuleRep({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'starter',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: true,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    const out = evaluateEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      now: () => 0,
    });
    expect(out.kind).toBe('unlinked');
  });

  it('records a redemption and returns fired for a fresh player', () => {
    insertKitRuleRep({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'starter',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: false,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    const out = evaluateEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      now: () => 1000,
    });
    expect(out.kind).toBe('redeemed');
    expect(out).toMatchObject({
      kind: 'redeemed',
      playerIgn: 'A',
    });
    const row = getDatabase()
      .prepare('SELECT * FROM kits_redemptions')
      .get() as { redeemed_at: number } | undefined;
    expect(row?.redeemed_at).toBe(1000);
  });

  it('returns cooldown inside the window', () => {
    insertKitRuleRep({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'starter',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: false,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    evaluateEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      now: () => 0,
    });
    const out = evaluateEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      now: () => 60_000, // 1 min later, cooldown is 5
    });
    expect(out.kind).toBe('cooldown');
    expect(out).toMatchObject({
      kind: 'cooldown',
      remainingMin: 4, // 5 - 1 = 4 ceil
    });
  });

  it('redeems again after the cooldown elapses', () => {
    insertKitRuleRep({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'starter',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: false,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    evaluateEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      now: () => 0,
    });
    const out = evaluateEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      now: () => 6 * 60_000,
    });
    expect(out.kind).toBe('redeemed');
  });
});

describe('kits.handleQuickChatEvent', () => {
  it('enqueues the kit givetoplayer command (control stream)', async () => {
    insertKitRuleRep({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'starter',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: false,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    handleQuickChatEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      log: noopLog,
      now: () => 0,
    });
    await __waitForDrain('a');
    expect(sent.map((s) => s.cmd)).toEqual([
      'kit givetoplayer "starter" "A"',
    ]);
  });

  it('also enqueues on_redeem_say when set', async () => {
    insertKitRuleRep({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'starter',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: false,
      onRedeemSay: '<color=green>🎁 {player}, you got {kit}!</color>',
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    handleQuickChatEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      log: noopLog,
    });
    await __waitForDrain('a');
    expect(sent.map((s) => s.cmd)).toContain(
      'say <color=green>🎁 A, you got starter!</color>',
    );
  });

  it('enqueues on_cooldown_say with substituted placeholders', async () => {
    insertKitRuleRep({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'starter',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: false,
      onRedeemSay: null,
      onCooldownSay: '<color=red>{remaining}m left</color>',
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    // First redemption at t=0
    handleQuickChatEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      log: noopLog,
      now: () => 0,
    });
    await __waitForDrain('a');
    // Inside cooldown at t=60_000 (1 min later → remaining = 4)
    handleQuickChatEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      log: noopLog,
      now: () => 60_000,
    });
    await __waitForDrain('a');
    const says = sent.filter((s) => s.cmd.startsWith('say'));
    const cooldownSay = says.find((s) => s.cmd.includes('left'));
    expect(cooldownSay).toBeTruthy();
    // 5-minute cooldown, 1 minute elapsed → remaining is 4 minutes
    expect(cooldownSay!.cmd).toContain('4m left');
  });

  it('no-op on no_rule / disabled', async () => {
    handleQuickChatEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      log: noopLog,
    });
    await __waitForDrain('a');
    expect(sent).toHaveLength(0);
  });

  it('tells an unlinked player to /link first', async () => {
    insertKitRuleRep({
      guildId: GUILD,
      serverId: 'a',
      kitName: 'starter',
      triggerQuickchat: 'NEED_Food',
      cooldownMin: 5,
      requiresLink: true,
      onRedeemSay: null,
      onCooldownSay: null,
      noticeChannel: 'LOCAL',
      createdBy: 'u',
    });
    handleQuickChatEvent(mkEvent('NEED_Food', 'A'), {
      guildId: GUILD,
      serverId: 'a',
      log: noopLog,
    });
    await __waitForDrain('a');
    expect(sent.map((s) => s.cmd).some((c) => c.includes('/link'))).toBe(
      true,
    );
  });
});

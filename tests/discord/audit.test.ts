import { describe, it, beforeEach, expect, vi } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { listAudit } from '~/db/repositories/audit.js';
import { VenomSecretBox } from '~/saas/crypto.js';
import { __resetWebhookSecretBoxForTests, __setWebhookSecretBoxForTests, migrateLegacyWebhookUrls } from '~/saas/webhook-secret-store.js';

// Mock the webhook adapter so postAudit does not actually hit Discord.
const { sendSpy } = vi.hoisted(() => ({
  sendSpy: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('~/discord/webhook.js', () => ({
  sendDiscordWebhook: (_url: string, payload: unknown) => sendSpy(payload),
}));

const { postAudit } = await import('~/discord/audit.js');

const TEST_DB = '/tmp/rb-postaudit-test.sqlite';
const GUILD = '111111111111111111';

describe('postAudit', () => {
  beforeEach(() => {
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    closeDatabase();
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
    // Insert a channels row so the webhook code path doesn't bail out.
    db.prepare(
      `INSERT INTO channels (
         guild_id, category_id, admin_hub_id, console_recv_id, console_send_id,
         audit_webhook_id, audit_webhook_url, console_webhook_id, console_webhook_url
       ) VALUES (?, 'a', 'a', 'a', 'a', 'a', 'https://example.com/wh', 'a', 'https://example.com/wh2')`,
    ).run(GUILD);
    __resetWebhookSecretBoxForTests();
    const webhookBox = new VenomSecretBox(Buffer.alloc(32, 0x5a));
    __setWebhookSecretBoxForTests(webhookBox, 1);
    migrateLegacyWebhookUrls(webhookBox, 1);
  });

  it('records the event in the audit_log table', async () => {
    await postAudit({
      guildId: GUILD,
      actorId: 'user-1',
      actorTag: 'tester#0001',
      action: 'server.add',
      target: 'main',
      details: '1.2.3.4:29416',
    });
    const { rows, total } = listAudit(GUILD);
    expect(total).toBe(1);
    expect(rows[0]).toMatchObject({
      guildId: GUILD,
      actorId: 'user-1',
      actorTag: 'tester#0001',
      action: 'server.add',
      target: 'main',
      details: '1.2.3.4:29416',
    });
  });

  it('does not throw when channels row is missing', async () => {
    getDatabase().prepare('DELETE FROM channels WHERE guild_id=?').run(GUILD);
    await expect(
      postAudit({
        guildId: GUILD,
        actorId: 'u',
        actorTag: 'u',
        action: 'x.y',
      }),
    ).resolves.toBeUndefined();
    // DB row should still be recorded even without webhook.
    const { total } = listAudit(GUILD);
    expect(total).toBe(1);
  });

  it('records null target and details when not provided', async () => {
    await postAudit({
      guildId: GUILD,
      actorId: 'u',
      actorTag: 'u',
      action: 'noop',
    });
    const { rows } = listAudit(GUILD);
    expect(rows[0].target).toBeNull();
    expect(rows[0].details).toBeNull();
  });

  // ── Turno 12: bot/webhook audit throttle ──────────────────────────
  describe('throttle (bot/webhook senders)', () => {
    beforeEach(async () => {
      const mod = await import('~/discord/audit-throttle.js');
      mod.__resetAuditThrottleForTests();
      sendSpy.mockClear();
    });

    it('always records DB row, even for throttled calls', async () => {
      const actor = 'webhook:12345';
      await postAudit({ guildId: GUILD, actorId: '12345', actorTag: actor, action: 'send.ok' });
      await postAudit({ guildId: GUILD, actorId: '12345', actorTag: actor, action: 'send.ok' });
      await postAudit({ guildId: GUILD, actorId: '12345', actorTag: actor, action: 'send.ok' });
      // All 3 are recorded in DB. Throttle only affects the webhook post.
      const { total } = listAudit(GUILD);
      expect(total).toBe(3);
    });

    it('skips webhook.send for throttled bot/webhook senders', async () => {
      const actor = 'webhook:99999';
      await postAudit({ guildId: GUILD, actorId: '99999', actorTag: actor, action: 'send.ok' });
      await postAudit({ guildId: GUILD, actorId: '99999', actorTag: actor, action: 'send.ok' });
      await postAudit({ guildId: GUILD, actorId: '99999', actorTag: actor, action: 'send.ok' });
      // Only the first one fires the webhook send.
      expect(sendSpy).toHaveBeenCalledTimes(1);
    });

    it('human senders are never throttled', async () => {
      const actor = 'tester#0001';
      await postAudit({ guildId: GUILD, actorId: 'u-1', actorTag: actor, action: 'send.ok' });
      await postAudit({ guildId: GUILD, actorId: 'u-1', actorTag: actor, action: 'send.ok' });
      await postAudit({ guildId: GUILD, actorId: 'u-1', actorTag: actor, action: 'send.ok' });
      expect(sendSpy).toHaveBeenCalledTimes(3);
    });
  });
});

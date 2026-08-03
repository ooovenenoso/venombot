import { existsSync, unlinkSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { VenomSecretBox } from '~/saas/crypto.js';
import {
  ENCRYPTED_WEBHOOK_MARKER,
  migrateLegacyWebhookUrls,
  readEncryptedWebhookUrl,
  resolvePersistedWebhookUrl,
  rotateEncryptedWebhookUrls,
} from '~/saas/webhook-secret-store.js';

const DB = '/tmp/venom-webhook-secret-test.sqlite';
const GUILD = '999999999999999992';

beforeEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${DB}${suffix}`)) unlinkSync(`${DB}${suffix}`);
  runMigrations(initDatabase(DB));
  getDatabase().prepare('INSERT INTO tenants(guild_id,display_name) VALUES(?,?)').run(GUILD, 'Webhook Guild');
  getDatabase().prepare(`INSERT INTO channels(
    guild_id,category_id,admin_hub_id,console_recv_id,console_send_id,
    audit_webhook_id,audit_webhook_url,console_webhook_id,console_webhook_url,
    killfeed_channel_id,killfeed_webhook_id,killfeed_webhook_url
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    GUILD, 'cat', 'admin', 'recv', 'send',
    'audit-id', 'https://discord.com/api/webhooks/audit-id/audit-token',
    'console-id', 'https://discord.com/api/webhooks/console-id/console-token',
    'kill', 'kill-id', 'https://discord.com/api/webhooks/kill-id/kill-token',
  );
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${DB}${suffix}`)) unlinkSync(`${DB}${suffix}`);
});

describe('VenomBot webhook secret storage', () => {
  it('migrates all persisted Discord webhook URLs to authenticated ciphertext', () => {
    const box = new VenomSecretBox(Buffer.alloc(32, 8));
    expect(migrateLegacyWebhookUrls(box, 3)).toEqual({ migrated: 3, alreadyEncrypted: 0 });
    const row = getDatabase().prepare(
      'SELECT audit_webhook_url,console_webhook_url,killfeed_webhook_url FROM channels WHERE guild_id=?',
    ).get(GUILD) as any;
    expect(row).toEqual({
      audit_webhook_url: ENCRYPTED_WEBHOOK_MARKER,
      console_webhook_url: ENCRYPTED_WEBHOOK_MARKER,
      killfeed_webhook_url: ENCRYPTED_WEBHOOK_MARKER,
    });
    expect(readEncryptedWebhookUrl(GUILD, 'audit', box)).toContain('/audit-id/audit-token');
    expect(readEncryptedWebhookUrl(GUILD, 'console', box)).toContain('/console-id/console-token');
    expect(readEncryptedWebhookUrl(GUILD, 'killfeed', box)).toContain('/kill-id/kill-token');
    expect(JSON.stringify(getDatabase().prepare('SELECT * FROM venom_secret_versions').all())).not.toContain('audit-token');
    expect(migrateLegacyWebhookUrls(box, 3)).toEqual({ migrated: 0, alreadyEncrypted: 3 });
  });

  it('fails closed on plaintext webhook compatibility reads', () => {
    const box = new VenomSecretBox(Buffer.alloc(32, 9));
    expect(() => resolvePersistedWebhookUrl(GUILD, 'audit', box)).toThrow(/plaintext webhook/i);
  });

  it('rotates each active webhook secret to a new key version', () => {
    const oldBox = new VenomSecretBox(Buffer.alloc(32, 10));
    const newBox = new VenomSecretBox(Buffer.alloc(32, 11));
    migrateLegacyWebhookUrls(oldBox, 1);
    expect(rotateEncryptedWebhookUrls(oldBox, newBox, 2)).toEqual({ rotated: 3 });
    expect(() => readEncryptedWebhookUrl(GUILD, 'audit', oldBox)).toThrow();
    expect(readEncryptedWebhookUrl(GUILD, 'audit', newBox)).toContain('/audit-id/audit-token');
    expect(getDatabase().prepare("SELECT count(*) AS n FROM venom_secret_versions WHERE kind LIKE 'discord_webhook_%' AND active=1").get())
      .toEqual({ n: 3 });
  });
});

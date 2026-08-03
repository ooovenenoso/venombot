import { chmodSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { __resetEnvForTests } from '~/env.js';
import { VenomSecretBox } from '~/saas/crypto.js';
import { __resetRconKeyringForTests, migrateLegacyRconPasswords } from '~/saas/secret-store.js';
import { validatePersistedSecrets } from '~/saas/secret-readiness.js';
import { __resetWebhookSecretBoxForTests, migrateLegacyWebhookUrls } from '~/saas/webhook-secret-store.js';

const DB = '/tmp/venom-secret-readiness.sqlite';
const RCON_KEY = '/tmp/venom-readiness-rcon.key';
const WEBHOOK_KEY = '/tmp/venom-readiness-webhook.key';
const GUILD = '999999999999999993';

beforeEach(() => {
  closeDatabase();
  for (const path of [DB, `${DB}-wal`, `${DB}-shm`, RCON_KEY, WEBHOOK_KEY]) rmSync(path, { force: true });
  writeFileSync(RCON_KEY, Buffer.alloc(32, 21).toString('base64url'), { mode: 0o640 });
  writeFileSync(WEBHOOK_KEY, Buffer.alloc(32, 22).toString('base64url'), { mode: 0o640 });
  chmodSync(RCON_KEY, 0o640); chmodSync(WEBHOOK_KEY, 0o640);
  process.env.DISCORD_TOKEN = 'test'; process.env.HOME_GUILD_ID = GUILD;
  process.env.VENOM_RCON_MASTER_KEY_FILE = RCON_KEY; process.env.VENOM_RCON_KEY_VERSION = '1';
  process.env.VENOM_WEBHOOK_MASTER_KEY_FILE = WEBHOOK_KEY; process.env.VENOM_WEBHOOK_KEY_VERSION = '1';
  __resetEnvForTests(); __resetRconKeyringForTests(); __resetWebhookSecretBoxForTests();
  runMigrations(initDatabase(DB));
  const db = getDatabase();
  db.prepare('INSERT INTO tenants(guild_id,display_name) VALUES(?,?)').run(GUILD, 'Readiness');
  db.prepare('INSERT INTO servers(id,guild_id,label,host,port,password) VALUES(?,?,?,?,?,?)').run('s1', GUILD, 'S1', '127.0.0.1', 28016, 'rcon');
  db.prepare(`INSERT INTO channels(guild_id,category_id,admin_hub_id,console_recv_id,console_send_id,audit_webhook_id,audit_webhook_url,console_webhook_id,console_webhook_url,killfeed_channel_id,killfeed_webhook_id,killfeed_webhook_url)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(GUILD, 'cat', 'admin', 'recv', 'send', 'a', 'https://discord.com/api/webhooks/1/a-token', 'c', 'https://discord.com/api/webhooks/2/c-token', 'kill', 'k', 'https://discord.com/api/webhooks/3/k-token');
  migrateLegacyRconPasswords(new VenomSecretBox(Buffer.alloc(32, 21)), 1);
  migrateLegacyWebhookUrls(new VenomSecretBox(Buffer.alloc(32, 22)), 1);
});

afterEach(() => {
  closeDatabase(); __resetEnvForTests(); __resetRconKeyringForTests(); __resetWebhookSecretBoxForTests();
  for (const path of [DB, `${DB}-wal`, `${DB}-shm`, RCON_KEY, WEBHOOK_KEY]) if (existsSync(path)) rmSync(path, { force: true });
});

describe('persisted secret readiness', () => {
  it('authenticates every active RCON and webhook ciphertext', () => {
    expect(validatePersistedSecrets()).toEqual({ ok: true, rcon: true, webhooks: true, errors: [] });
  });

  it('fails closed for corrupt ciphertext and missing active secrets', () => {
    getDatabase().prepare("UPDATE venom_secret_versions SET ciphertext='corrupt' WHERE kind='rcon_password' AND active=1").run();
    getDatabase().prepare("DELETE FROM venom_secret_versions WHERE kind='discord_webhook_audit' AND active=1").run();
    const result = validatePersistedSecrets();
    expect(result).toMatchObject({ ok: false, rcon: false, webhooks: false });
    expect(result.errors).toEqual(expect.arrayContaining([
      `rcon_decrypt:${GUILD}:s1`,
      `webhook_active_count:${GUILD}:audit:0`,
    ]));
  });
});

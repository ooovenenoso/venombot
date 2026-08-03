import { closeDatabase, initDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { loadPrivateKeyFile, VenomSecretBox } from '../src/saas/crypto.js';
import { rotateEncryptedRconPasswords } from '../src/saas/secret-store.js';
import { rotateEncryptedWebhookUrls } from '../src/saas/webhook-secret-store.js';

function arg(name: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const value = i >= 0 ? process.argv[i + 1] : undefined;
  if (!value) throw new Error(`Missing --${name}`);
  return value;
}

try {
  const dbPath = arg('db');
  const kind = arg('kind');
  if (!['rcon', 'webhook'].includes(kind)) throw new Error('--kind must be rcon or webhook');
  const oldBox = new VenomSecretBox(loadPrivateKeyFile(arg('old-key'), 'previous rotation key'));
  const newBox = new VenomSecretBox(loadPrivateKeyFile(arg('new-key'), 'new rotation key'));
  const newVersion = Number(arg('new-version'));
  if (!Number.isInteger(newVersion) || newVersion < 1) throw new Error('--new-version must be a positive integer');
  runMigrations(initDatabase(dbPath));
  const result: Record<string, unknown> = { ok: true, newVersion };
  if (kind === 'rcon') result.rcon = rotateEncryptedRconPasswords(oldBox, newBox, newVersion);
  if (kind === 'webhook') result.webhook = rotateEncryptedWebhookUrls(oldBox, newBox, newVersion);
  console.log(JSON.stringify(result));
  closeDatabase();
} catch (error) {
  closeDatabase();
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
}

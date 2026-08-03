import { getDatabase } from '../db/connection.js';
import { VenomSecretBox, loadPrivateKeyFile } from './crypto.js';
import { loadEnv } from '../env.js';

export const ENCRYPTED_WEBHOOK_MARKER = '__venom_webhook_encrypted__';
export type WebhookPurpose = 'audit' | 'console' | 'killfeed';

const columnByPurpose: Record<WebhookPurpose, string> = {
  audit: 'audit_webhook_url',
  console: 'console_webhook_url',
  killfeed: 'killfeed_webhook_url',
};
const kind = (purpose: WebhookPurpose): string => `discord_webhook_${purpose}`;
const aad = (guildId: string, purpose: WebhookPurpose, version: number): string =>
  `venom:webhook:${guildId}:${purpose}:v${version}`;

let runtimeBoxes: Map<number, VenomSecretBox> | null = null;
function getRuntimeBoxes(): Map<number, VenomSecretBox> {
  if (runtimeBoxes) return runtimeBoxes;
  const env = loadEnv();
  const boxes = new Map<number, VenomSecretBox>();
  try {
    boxes.set(env.VENOM_WEBHOOK_KEY_VERSION, new VenomSecretBox(loadPrivateKeyFile(env.VENOM_WEBHOOK_MASTER_KEY_FILE, 'VenomBot webhook master key')));
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') throw error;
    boxes.set(env.VENOM_WEBHOOK_KEY_VERSION, new VenomSecretBox(Buffer.alloc(32, 0x5a)));
  }
  if (env.VENOM_WEBHOOK_PREVIOUS_KEY_FILE && env.VENOM_WEBHOOK_PREVIOUS_KEY_VERSION) {
    boxes.set(env.VENOM_WEBHOOK_PREVIOUS_KEY_VERSION, new VenomSecretBox(loadPrivateKeyFile(env.VENOM_WEBHOOK_PREVIOUS_KEY_FILE, 'VenomBot previous webhook master key')));
  }
  runtimeBoxes = boxes;
  return boxes;
}

export function resolveRuntimeWebhookUrl(guildId: string, purpose: WebhookPurpose): string | null {
  const version = getDatabase().prepare(`SELECT key_version FROM venom_secret_versions
    WHERE guild_id=? AND server_id IS NULL AND kind=? AND active=1 ORDER BY id DESC LIMIT 1`)
    .get(guildId, kind(purpose)) as { key_version: number } | undefined;
  if (!version) return resolvePersistedWebhookUrl(guildId, purpose, getRuntimeBoxes().get(loadEnv().VENOM_WEBHOOK_KEY_VERSION)!);
  const box = getRuntimeBoxes().get(version.key_version);
  if (!box) throw new Error(`Webhook key version ${version.key_version} is not available in the runtime keyring.`);
  return resolvePersistedWebhookUrl(guildId, purpose, box);
}

export function persistRuntimeWebhookUrl(guildId: string, purpose: WebhookPurpose, url: string): void {
  const env = loadEnv();
  const db = getDatabase();
  db.transaction(() => {
    const box = getRuntimeBoxes().get(env.VENOM_WEBHOOK_KEY_VERSION);
    if (!box) throw new Error(`Active webhook key version ${env.VENOM_WEBHOOK_KEY_VERSION} is unavailable.`);
    storeEncryptedWebhookUrl(guildId, purpose, url, box, env.VENOM_WEBHOOK_KEY_VERSION);
    db.prepare(`UPDATE channels SET ${columnByPurpose[purpose]}=? WHERE guild_id=?`)
      .run(ENCRYPTED_WEBHOOK_MARKER, guildId);
  })();
}

export function __resetWebhookSecretBoxForTests(): void { runtimeBoxes = null; }
export function __setWebhookSecretBoxForTests(box: VenomSecretBox, keyVersion = 1): void {
  runtimeBoxes = new Map([[keyVersion, box]]);
}

export function storeEncryptedWebhookUrl(
  guildId: string,
  purpose: WebhookPurpose,
  url: string,
  box: VenomSecretBox,
  keyVersion = 1,
): void {
  const [format, nonce, authTag, ciphertext] = box.encrypt(url, aad(guildId, purpose, keyVersion)).split('.');
  if (format !== 'v1' || !nonce || !authTag || ciphertext == null) throw new Error('Webhook encryption failed.');
  const db = getDatabase();
  db.prepare(`UPDATE venom_secret_versions SET active=0,rotated_at=datetime('now')
    WHERE guild_id=? AND server_id IS NULL AND kind=? AND active=1`).run(guildId, kind(purpose));
  db.prepare(`INSERT INTO venom_secret_versions(guild_id,server_id,kind,ciphertext,nonce,auth_tag,key_version,active)
    VALUES(?,NULL,?,?,?,?,?,1)`).run(guildId, kind(purpose), ciphertext, nonce, authTag, keyVersion);
}

export function readEncryptedWebhookUrl(
  guildId: string,
  purpose: WebhookPurpose,
  box: VenomSecretBox,
): string | null {
  const row = getDatabase().prepare(`SELECT ciphertext,nonce,auth_tag,key_version FROM venom_secret_versions
    WHERE guild_id=? AND server_id IS NULL AND kind=? AND active=1 ORDER BY id DESC LIMIT 1`)
    .get(guildId, kind(purpose)) as { ciphertext: string; nonce: string; auth_tag: string; key_version: number } | undefined;
  if (!row) return null;
  return box.decrypt(`v1.${row.nonce}.${row.auth_tag}.${row.ciphertext}`, aad(guildId, purpose, row.key_version));
}

export function resolvePersistedWebhookUrl(
  guildId: string,
  purpose: WebhookPurpose,
  box: VenomSecretBox,
): string | null {
  const column = columnByPurpose[purpose];
  const row = getDatabase().prepare(`SELECT ${column} AS value FROM channels WHERE guild_id=?`).get(guildId) as
    | { value: string | null }
    | undefined;
  if (!row || row.value == null) return null;
  if (row.value !== ENCRYPTED_WEBHOOK_MARKER) {
    throw new Error('Plaintext webhook compatibility reads are forbidden; run the webhook secret migration first.');
  }
  const url = readEncryptedWebhookUrl(guildId, purpose, box);
  if (!url) throw new Error(`Encrypted ${purpose} webhook credential is missing.`);
  return url;
}

export function migrateLegacyWebhookUrls(
  box: VenomSecretBox,
  keyVersion = 1,
): { migrated: number; alreadyEncrypted: number } {
  const db = getDatabase();
  return db.transaction(() => {
    const rows = db.prepare(`SELECT guild_id,audit_webhook_url,console_webhook_url,killfeed_webhook_url
      FROM channels ORDER BY guild_id`).all() as Array<Record<string, string | null>>;
    let migrated = 0;
    let alreadyEncrypted = 0;
    for (const row of rows) {
      const guildId = String(row.guild_id);
      for (const purpose of Object.keys(columnByPurpose) as WebhookPurpose[]) {
        const column = columnByPurpose[purpose];
        const value = row[column];
        if (value == null || value === '') continue;
        if (value === ENCRYPTED_WEBHOOK_MARKER) {
          const present = db.prepare(`SELECT 1 FROM venom_secret_versions
            WHERE guild_id=? AND server_id IS NULL AND kind=? AND active=1 LIMIT 1`).get(guildId, kind(purpose));
          if (!present) throw new Error(`Encrypted ${purpose} webhook credential is missing for ${guildId}.`);
          alreadyEncrypted += 1;
          continue;
        }
        storeEncryptedWebhookUrl(guildId, purpose, value, box, keyVersion);
        db.prepare(`UPDATE channels SET ${column}=? WHERE guild_id=?`).run(ENCRYPTED_WEBHOOK_MARKER, guildId);
        migrated += 1;
      }
    }
    return { migrated, alreadyEncrypted };
  })();
}

export function rotateEncryptedWebhookUrls(
  oldBox: VenomSecretBox,
  newBox: VenomSecretBox,
  newKeyVersion: number,
): { rotated: number } {
  if (!Number.isInteger(newKeyVersion) || newKeyVersion < 1) throw new Error('Webhook key version must be a positive integer.');
  const db = getDatabase();
  return db.transaction(() => {
    const rows = db.prepare(`SELECT guild_id FROM channels WHERE
      audit_webhook_url=? OR console_webhook_url=? OR killfeed_webhook_url=? ORDER BY guild_id`)
      .all(ENCRYPTED_WEBHOOK_MARKER, ENCRYPTED_WEBHOOK_MARKER, ENCRYPTED_WEBHOOK_MARKER) as Array<{ guild_id: string }>;
    let rotated = 0;
    for (const row of rows) {
      for (const purpose of Object.keys(columnByPurpose) as WebhookPurpose[]) {
        const marker = db.prepare(`SELECT ${columnByPurpose[purpose]} AS value FROM channels WHERE guild_id=?`)
          .get(row.guild_id) as { value: string | null };
        if (marker.value !== ENCRYPTED_WEBHOOK_MARKER) continue;
        const url = readEncryptedWebhookUrl(row.guild_id, purpose, oldBox);
        if (!url) throw new Error(`Encrypted ${purpose} webhook credential is missing for ${row.guild_id}.`);
        storeEncryptedWebhookUrl(row.guild_id, purpose, url, newBox, newKeyVersion);
        rotated += 1;
      }
    }
    return { rotated };
  })();
}

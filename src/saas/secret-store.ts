import { getDatabase } from '../db/connection.js';
import { VenomSecretBox, loadPrivateKeyFile } from './crypto.js';
import { loadEnv } from '../env.js';

const RCON_KIND = 'rcon_password';
export const ENCRYPTED_PASSWORD_MARKER = '__venom_encrypted__';

export function storeEncryptedRconPassword(
  guildId: string,
  serverId: string,
  password: string,
  box: VenomSecretBox,
  keyVersion = 1,
): void {
  const aad = `venom:rcon:${guildId}:${serverId}:v${keyVersion}`;
  const [format, nonce, authTag, ciphertext] = box.encrypt(password, aad).split('.');
  if (format !== 'v1' || !nonce || !authTag || ciphertext == null) throw new Error('RCON encryption failed.');
  const db = getDatabase();
  db.prepare(
    `UPDATE venom_secret_versions SET active=0,rotated_at=datetime('now')
     WHERE guild_id=? AND server_id=? AND kind=? AND active=1`,
  ).run(guildId, serverId, RCON_KIND);
  db.prepare(
    `INSERT INTO venom_secret_versions(guild_id,server_id,kind,ciphertext,nonce,auth_tag,key_version,active)
     VALUES(?,?,?,?,?,?,?,1)`,
  ).run(guildId, serverId, RCON_KIND, ciphertext, nonce, authTag, keyVersion);
}

export function readEncryptedRconPassword(
  guildId: string,
  serverId: string,
  box: VenomSecretBox,
): string | null {
  const row = getDatabase().prepare(
    `SELECT ciphertext,nonce,auth_tag,key_version FROM venom_secret_versions
     WHERE guild_id=? AND server_id=? AND kind=? AND active=1 ORDER BY id DESC LIMIT 1`,
  ).get(guildId, serverId, RCON_KIND) as
    | { ciphertext: string; nonce: string; auth_tag: string; key_version: number }
    | undefined;
  if (!row) return null;
  const aad = `venom:rcon:${guildId}:${serverId}:v${row.key_version}`;
  return box.decrypt(`v1.${row.nonce}.${row.auth_tag}.${row.ciphertext}`, aad);
}

export type RconMigrationResult = { migrated: number; alreadyEncrypted: number };

export function migrateLegacyRconPasswords(box: VenomSecretBox, keyVersion = 1): RconMigrationResult {
  const db = getDatabase();
  return db.transaction(() => {
    const rows = db.prepare('SELECT guild_id, id, password FROM servers ORDER BY guild_id,id').all() as Array<{
      guild_id: string; id: string; password: string;
    }>;
    let migrated = 0;
    let alreadyEncrypted = 0;
    for (const row of rows) {
      if (row.password === ENCRYPTED_PASSWORD_MARKER) {
        const present = db.prepare(`SELECT 1 FROM venom_secret_versions
          WHERE guild_id=? AND server_id=? AND kind=? AND active=1 LIMIT 1`).get(row.guild_id, row.id, RCON_KIND);
        if (!present) throw new Error(`Encrypted RCON credential is missing for ${row.guild_id}:${row.id}.`);
        alreadyEncrypted += 1;
        continue;
      }
      if (!row.password) throw new Error(`Legacy RCON credential is empty for ${row.guild_id}:${row.id}.`);
      storeEncryptedRconPassword(row.guild_id, row.id, row.password, box, keyVersion);
      db.prepare('UPDATE servers SET password=?,updated_at=datetime(\'now\') WHERE guild_id=? AND id=?')
        .run(ENCRYPTED_PASSWORD_MARKER, row.guild_id, row.id);
      migrated += 1;
    }
    return { migrated, alreadyEncrypted };
  })();
}

export function resolvePersistedRconPassword(guildId: string, serverId: string, box: VenomSecretBox): string {
  const row = getDatabase().prepare('SELECT password FROM servers WHERE guild_id=? AND id=?').get(guildId, serverId) as
    | { password: string }
    | undefined;
  if (!row) throw new Error('Persisted RCON server was not found.');
  if (row.password !== ENCRYPTED_PASSWORD_MARKER) {
    throw new Error('Legacy plaintext RCON credential is forbidden; run the secret migration first.');
  }
  const password = readEncryptedRconPassword(guildId, serverId, box);
  if (!password) throw new Error('Encrypted RCON credential is missing.');
  return password;
}

export function rotateEncryptedRconPasswords(
  oldBox: VenomSecretBox,
  newBox: VenomSecretBox,
  newKeyVersion: number,
): { rotated: number } {
  if (!Number.isInteger(newKeyVersion) || newKeyVersion < 1) throw new Error('RCON key version must be a positive integer.');
  const db = getDatabase();
  return db.transaction(() => {
    const rows = db.prepare("SELECT guild_id,id FROM servers WHERE password=? ORDER BY guild_id,id")
      .all(ENCRYPTED_PASSWORD_MARKER) as Array<{ guild_id: string; id: string }>;
    for (const row of rows) {
      const password = readEncryptedRconPassword(row.guild_id, row.id, oldBox);
      if (!password) throw new Error(`Encrypted RCON credential is missing for ${row.guild_id}:${row.id}.`);
      storeEncryptedRconPassword(row.guild_id, row.id, password, newBox, newKeyVersion);
    }
    return { rotated: rows.length };
  })();
}

let runtimeRconBoxes: Map<number, VenomSecretBox> | null = null;
function getRuntimeRconBoxes(): Map<number, VenomSecretBox> {
  if (runtimeRconBoxes) return runtimeRconBoxes;
  const env = loadEnv();
  const boxes = new Map<number, VenomSecretBox>();
  boxes.set(env.VENOM_RCON_KEY_VERSION, new VenomSecretBox(loadPrivateKeyFile(env.VENOM_RCON_MASTER_KEY_FILE, 'VenomBot RCON master key')));
  if (env.VENOM_RCON_PREVIOUS_KEY_FILE && env.VENOM_RCON_PREVIOUS_KEY_VERSION) {
    boxes.set(env.VENOM_RCON_PREVIOUS_KEY_VERSION, new VenomSecretBox(loadPrivateKeyFile(env.VENOM_RCON_PREVIOUS_KEY_FILE, 'VenomBot previous RCON master key')));
  }
  runtimeRconBoxes = boxes;
  return boxes;
}

export function resolveRuntimeRconPassword(guildId: string, serverId: string): string {
  const version = getDatabase().prepare(`SELECT key_version FROM venom_secret_versions
    WHERE guild_id=? AND server_id=? AND kind=? AND active=1 ORDER BY id DESC LIMIT 1`)
    .get(guildId, serverId, RCON_KIND) as { key_version: number } | undefined;
  if (!version) throw new Error('Encrypted RCON credential is missing.');
  const box = getRuntimeRconBoxes().get(version.key_version);
  if (!box) throw new Error(`RCON key version ${version.key_version} is not available in the runtime keyring.`);
  return resolvePersistedRconPassword(guildId, serverId, box);
}

export function __resetRconKeyringForTests(): void { runtimeRconBoxes = null; }

export function deleteEncryptedRconPasswords(guildId: string, serverId: string): void {
  getDatabase().prepare(
    'DELETE FROM venom_secret_versions WHERE guild_id=? AND server_id=? AND kind=?',
  ).run(guildId, serverId, RCON_KIND);
}

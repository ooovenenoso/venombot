import { existsSync, unlinkSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { VenomSecretBox } from '~/saas/crypto.js';
import {
  ENCRYPTED_PASSWORD_MARKER,
  migrateLegacyRconPasswords,
  readEncryptedRconPassword,
  resolvePersistedRconPassword,
  rotateEncryptedRconPasswords,
} from '~/saas/secret-store.js';

const DB = '/tmp/venom-secret-migration-test.sqlite';
const GUILD = '999999999999999991';

beforeEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${DB}${suffix}`)) unlinkSync(`${DB}${suffix}`);
  runMigrations(initDatabase(DB));
  getDatabase().prepare('INSERT INTO tenants(guild_id,display_name) VALUES(?,?)').run(GUILD, 'Migration Guild');
  getDatabase().prepare('INSERT INTO servers(id,guild_id,label,host,port,password) VALUES(?,?,?,?,?,?)')
    .run('prod', GUILD, 'Production', '203.0.113.20', 28016, 'legacy-rcon-password');
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${DB}${suffix}`)) unlinkSync(`${DB}${suffix}`);
});

describe('VenomBot persisted-secret migration and rotation', () => {
  it('migrates every plaintext RCON password atomically and idempotently', () => {
    const box = new VenomSecretBox(Buffer.alloc(32, 1));
    expect(migrateLegacyRconPasswords(box, 4)).toEqual({ migrated: 1, alreadyEncrypted: 0 });
    const row = getDatabase().prepare('SELECT password FROM servers WHERE guild_id=? AND id=?').get(GUILD, 'prod') as any;
    expect(row.password).toBe(ENCRYPTED_PASSWORD_MARKER);
    expect(readEncryptedRconPassword(GUILD, 'prod', box)).toBe('legacy-rcon-password');
    expect(migrateLegacyRconPasswords(box, 4)).toEqual({ migrated: 0, alreadyEncrypted: 1 });
    expect(JSON.stringify(getDatabase().prepare('SELECT * FROM venom_secret_versions').all())).not.toContain('legacy-rcon-password');
  });

  it('fails closed instead of using a legacy plaintext compatibility read', () => {
    const box = new VenomSecretBox(Buffer.alloc(32, 2));
    expect(() => resolvePersistedRconPassword(GUILD, 'prod', box)).toThrow(/legacy plaintext/i);
    expect(getDatabase().prepare('SELECT count(*) AS n FROM venom_secret_versions').get()).toEqual({ n: 0 });
  });

  it('rotates active ciphertext to a new key version without plaintext persistence', () => {
    const oldBox = new VenomSecretBox(Buffer.alloc(32, 3));
    const newBox = new VenomSecretBox(Buffer.alloc(32, 4));
    migrateLegacyRconPasswords(oldBox, 1);
    expect(rotateEncryptedRconPasswords(oldBox, newBox, 2)).toEqual({ rotated: 1 });
    expect(() => readEncryptedRconPassword(GUILD, 'prod', oldBox)).toThrow();
    expect(readEncryptedRconPassword(GUILD, 'prod', newBox)).toBe('legacy-rcon-password');
    const versions = getDatabase().prepare(
      "SELECT key_version,active,rotated_at FROM venom_secret_versions WHERE guild_id=? AND server_id=? AND kind='rcon_password' ORDER BY id",
    ).all(GUILD, 'prod') as any[];
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatchObject({ key_version: 1, active: 0 });
    expect(versions[0].rotated_at).not.toBeNull();
    expect(versions[1]).toMatchObject({ key_version: 2, active: 1, rotated_at: null });
  });
});

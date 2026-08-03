#!/usr/bin/env node
import Database from 'better-sqlite3';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

const MAGIC = Buffer.from('VNBK1');

function usage() {
  console.error('Usage: venom-backup.mjs backup <database> <key-file> <backup-dir> | restore <backup> <key-file> <output-db>');
  process.exit(2);
}

async function loadKey(path) {
  const info = await stat(path);
  if ((info.mode & 0o037) !== 0) throw new Error(`Key file ${path} may be group-readable but must not be group-writable or world-accessible.`);
  const raw = (await readFile(path, 'utf8')).trim();
  const key = Buffer.from(raw, 'base64url');
  if (key.length !== 32) throw new Error('Backup key must decode to exactly 32 bytes.');
  return key;
}

function encrypt(payload, key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
  return Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), ciphertext]);
}

function decrypt(payload, key) {
  if (payload.length < 34 || !payload.subarray(0, 5).equals(MAGIC)) throw new Error('Invalid VenomBot backup format.');
  const nonce = payload.subarray(5, 17);
  const tag = payload.subarray(17, 33);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload.subarray(33)), decipher.final()]);
}

async function backup(databasePath, keyPath, backupDir) {
  const dbPath = resolve(databasePath);
  const outDir = resolve(backupDir);
  const key = await loadKey(keyPath);
  await mkdir(outDir, { recursive: true, mode: 0o700 });
  await chmod(outDir, 0o700);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshot = join(outDir, `.snapshot-${process.pid}.sqlite`);
  const temp = join(outDir, `.venombot-${process.pid}.tmp`);
  const output = join(outDir, `venombot-${stamp}.sqlite.aesgcm`);
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try { await db.backup(snapshot); } finally { db.close(); }
  try {
    const verify = new Database(snapshot, { readonly: true, fileMustExist: true });
    const integrity = verify.pragma('integrity_check', { simple: true });
    verify.close();
    if (integrity !== 'ok') throw new Error(`SQLite snapshot integrity check failed: ${integrity}`);
    await writeFile(temp, encrypt(await readFile(snapshot), key), { mode: 0o600, flag: 'wx' });
    await rename(temp, output);
    await chmod(output, 0o600);
  } finally {
    await unlink(snapshot).catch(() => {});
    await unlink(temp).catch(() => {});
  }
  const retentionDays = Math.max(1, Number(process.env.VENOM_BACKUP_RETENTION_DAYS ?? 14));
  const cutoff = Date.now() - retentionDays * 86_400_000;
  for (const name of await readdir(outDir)) {
    if (!/^venombot-.*\.sqlite\.aesgcm$/.test(name) || name === basename(output)) continue;
    const candidate = join(outDir, name);
    if ((await stat(candidate)).mtimeMs < cutoff) await unlink(candidate);
  }
  console.log(JSON.stringify({ ok: true, action: 'backup', output, source: basename(dbPath), retentionDays }));
}

async function restore(backupPath, keyPath, outputPath) {
  const input = resolve(backupPath);
  const output = resolve(outputPath);
  const key = await loadKey(keyPath);
  await mkdir(dirname(output), { recursive: true, mode: 0o700 });
  await writeFile(output, decrypt(await readFile(input), key), { mode: 0o600, flag: 'wx' });
  try {
    const db = new Database(output, { readonly: true, fileMustExist: true });
    const integrity = db.pragma('integrity_check', { simple: true });
    const tables = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get().n;
    db.close();
    if (integrity !== 'ok') throw new Error(`Restored SQLite integrity check failed: ${integrity}`);
    console.log(JSON.stringify({ ok: true, action: 'restore', output, integrity, tables }));
  } catch (error) {
    await unlink(output).catch(() => {});
    throw error;
  }
}

const [action, first, key, third] = process.argv.slice(2);
if (!action || !first || !key || !third) usage();
try {
  if (action === 'backup') await backup(first, key, third);
  else if (action === 'restore') await restore(first, key, third);
  else usage();
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
}

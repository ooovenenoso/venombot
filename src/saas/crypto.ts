import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

export function loadPrivateKeyFile(path: string, label: string): Buffer {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error(`${label} path is not a regular file.`);
  if ((stat.mode & 0o037) !== 0) {
    throw new Error(`${label} file permissions are too broad; expected 600 or group-readable 640.`);
  }
  const text = readFileSync(path, 'utf8').trim();
  let key: Buffer;
  if (/^[a-fA-F0-9]{64}$/.test(text)) key = Buffer.from(text, 'hex');
  else {
    try { key = Buffer.from(text, 'base64url'); }
    catch { throw new Error(`${label} is not valid base64url or hex.`); }
  }
  if (key.length !== 32) throw new Error(`${label} must decode to exactly 32 bytes.`);
  return key;
}

export class VenomSecretBox {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error('Venom secret-box key must be 32 bytes.');
  }

  encrypt(value: string, aad: string): string {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return ['v1', nonce.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.');
  }

  decrypt(packed: string, aad: string): string {
    const [version, nonceText, tagText, ciphertextText] = packed.split('.');
    if (version !== 'v1' || !nonceText || !tagText || ciphertextText == null) throw new Error('Encrypted Venom payload has an unsupported format.');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(nonceText, 'base64url'));
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ciphertextText, 'base64url')), decipher.final()]).toString('utf8');
  }
}

export function signOnboardingToken(sessionId: string, expiresAtMs: number, key: Buffer): string {
  const expiry = Math.floor(expiresAtMs / 1000).toString(36);
  const message = `${sessionId}.${expiry}`;
  const signature = createHmac('sha256', key).update(message).digest().subarray(0, 16).toString('base64url');
  return `${message}.${signature}`;
}

export function verifyOnboardingToken(token: string, key: Buffer, nowMs = Date.now()): { sessionId: string; expiresAtMs: number } | null {
  const [sessionId, expiry, signature, extra] = token.split('.');
  if (!sessionId || !expiry || !signature || extra) return null;
  const expiresAtMs = Number.parseInt(expiry, 36) * 1000;
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) return null;
  const expected = createHmac('sha256', key).update(`${sessionId}.${expiry}`).digest().subarray(0, 16);
  let supplied: Buffer;
  try { supplied = Buffer.from(signature, 'base64url'); } catch { return null; }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  return { sessionId, expiresAtMs };
}

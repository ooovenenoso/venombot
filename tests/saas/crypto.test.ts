import { chmodSync, existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { loadPrivateKeyFile, signOnboardingToken, VenomSecretBox, verifyOnboardingToken } from '~/saas/crypto.js';

const KEY = '/tmp/venom-crypto-test.key';
afterEach(() => { if (existsSync(KEY)) unlinkSync(KEY); });

describe('VenomBot onboarding cryptography', () => {
  it('requires a private 32-byte key file and authenticates payload context', () => {
    writeFileSync(KEY, Buffer.alloc(32, 7).toString('base64url'), { mode: 0o600 });
    chmodSync(KEY, 0o600);
    const key = loadPrivateKeyFile(KEY, 'test key');
    const box = new VenomSecretBox(key);
    const encrypted = box.encrypt('rcon-password', 'guild:g1:session:s1');
    expect(encrypted).not.toContain('rcon-password');
    expect(box.decrypt(encrypted, 'guild:g1:session:s1')).toBe('rcon-password');
    expect(() => box.decrypt(encrypted, 'guild:g2:session:s1')).toThrow();
    chmodSync(KEY, 0o640);
    expect(loadPrivateKeyFile(KEY, 'test key')).toHaveLength(32);
    chmodSync(KEY, 0o644);
    expect(() => loadPrivateKeyFile(KEY, 'test key')).toThrow(/permissions/);
  });

  it('signs compact expiring onboarding tokens', () => {
    const key = Buffer.alloc(32, 9);
    const token = signOnboardingToken('session123', Date.now() + 60_000, key);
    expect(token.length).toBeLessThan(100);
    expect(verifyOnboardingToken(token, key)?.sessionId).toBe('session123');
    expect(verifyOnboardingToken(token, Buffer.alloc(32, 8))).toBeNull();
    expect(verifyOnboardingToken(signOnboardingToken('old', Date.now() - 1_000, key), key)).toBeNull();
  });
});

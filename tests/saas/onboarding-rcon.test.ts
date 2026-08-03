import { describe, expect, it } from 'vitest';
import { resolvePublicRconEndpoint } from '~/saas/onboarding-rcon.js';

describe('hosted onboarding endpoint validation', () => {
  it.each(['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.10.2', '::1', 'fd00::1'])(
    'rejects private or reserved endpoint %s',
    async (host) => {
      await expect(resolvePublicRconEndpoint(host, 28016)).rejects.toThrow(/not accepted/);
    },
  );

  it('normalizes and fingerprints a public endpoint including its port', async () => {
    const first = await resolvePublicRconEndpoint('8.8.8.8', 28016);
    const same = await resolvePublicRconEndpoint('8.8.8.8', 28016);
    const otherPort = await resolvePublicRconEndpoint('8.8.8.8', 28017);
    expect(first.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(same.fingerprint).toBe(first.fingerprint);
    expect(otherPort.fingerprint).not.toBe(first.fingerprint);
  });
});

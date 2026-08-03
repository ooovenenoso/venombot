import { describe, expect, it } from 'vitest';
import { resolveClientIp } from '~/http/client-ip.js';

describe('resolveClientIp', () => {
  const trusted = new Set(['127.0.0.1', '10.0.0.2']);

  it('ignores forwarding headers from an untrusted peer', () => {
    expect(resolveClientIp('198.51.100.20', '203.0.113.1', trusted)).toBe('198.51.100.20');
  });

  it('uses the rightmost untrusted hop instead of attacker-controlled leftmost XFF', () => {
    expect(resolveClientIp('127.0.0.1', '203.0.113.77, 198.51.100.20', trusted)).toBe('198.51.100.20');
  });

  it('removes every trusted proxy from the right side of the chain', () => {
    expect(resolveClientIp('127.0.0.1', '198.51.100.20, 10.0.0.2', trusted)).toBe('198.51.100.20');
  });

  it('fails closed to the socket peer for malformed XFF', () => {
    expect(resolveClientIp('127.0.0.1', 'not-an-ip', trusted)).toBe('127.0.0.1');
  });
});

import { describe, expect, it } from 'vitest';
import { isSpammyKitRedemption } from '../../src/modules/kits/spam-guard.js';

describe('isSpammyKitRedemption', () => {
  it('returns null (allowed) when no prior event is on record', () => {
    expect(isSpammyKitRedemption('SamplePlayer', 0)).toBeNull();
  });

  it('allows up to MAX events inside the rolling window', () => {
    const now = 10_000;
    const history = [now - 2500, now - 2000, now - 1500];
    // 3 prior + 1 current = 4 → still allowed
    expect(isSpammyKitRedemption('SamplePlayer', now, { history })).toBeNull();
  });

  it('flags spam on the 5th attempt inside the rolling window', () => {
    const now = 10_000;
    const history = [now - 4000, now - 3000, now - 2000, now - 1000];
    // 4 prior → 5th is over the limit
    expect(isSpammyKitRedemption('SamplePlayer', now, { history })).toBe(
      'too many kit redemptions in the last 10s',
    );
  });

  it('does not flag when the last events are spread out', () => {
    const now = 30_000;
    const history = [now - 4_000, now - 8_000, now - 12_000, now - 20_000];
    expect(isSpammyKitRedemption('SamplePlayer', now, { history })).toBeNull();
  });
});
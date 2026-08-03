import { describe, expect, it } from 'vitest';
import { buildKitCooldownSay } from '../../src/modules/kits/form.js';

describe('buildKitCooldownSay', () => {
  it('mentions the player by ign and lists remaining minutes', () => {
    expect(buildKitCooldownSay({ player: 'SamplePlayer', kit: 'welcome', remaining: 7 })).toBe(
      '<color=red><b>SamplePlayer</b></color>, ' +
        '<color=yellow><b>welcome</b></color> ' +
        'is on cooldown for <color=orange><b>7</b></color> more min.',
    );
  });

  it('uses a singular minute label for remaining=1', () => {
    expect(buildKitCooldownSay({ player: 'SamplePlayer', kit: 'welcome', remaining: 1 })).toContain(
      'for <color=orange><b>1</b></color> more min.',
    );
  });
});
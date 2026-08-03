import { describe, expect, it } from 'vitest';
import { buildKitLifecycleSay } from '../../src/modules/kits/form.js';

describe('buildKitLifecycleSay', () => {
  it('announces the kit and its category:friendly-label trigger when created', () => {
    expect(buildKitLifecycleSay('created', 'Need', 'NEED_Wood', 'welcome')).toBe(
      '<color=green>New kit available:</color> ' +
        '<color=yellow><b>welcome</b></color> on ' +
        '<color=cyan><b>Need: wood</b></color>.',
    );
  });

  it('announces the kit and its category:friendly-label trigger when removed', () => {
    expect(buildKitLifecycleSay('removed', 'Need', 'NEED_Wood', 'welcome')).toBe(
      '<color=red>Kit removed:</color> ' +
        '<color=yellow><b>welcome</b></color> ' +
        '(<color=cyan>Need: wood</color>).',
    );
  });
});
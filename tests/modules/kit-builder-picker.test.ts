import { describe, expect, it } from 'vitest';
import {
  searchRustItems,
  RUST_ITEMS,
} from '../../src/modules/kit-builder/item-catalog.js';

describe('kit builder picker precedence', () => {
  it('returns shortname matches ranked by exact start, then prefix, then contains', () => {
    const matches = searchRustItems('rifle');
    const shorts = matches.map((item) => item.shortname);
    expect(shorts[0]).toBe('rifle.ak');
    expect(shorts.indexOf('rifle.bolt')).toBeLessThan(shorts.indexOf('ammo.rifle'));
  });

  it('matches both name and shortname with case-insensitive contains', () => {
    expect(searchRustItems('AK').some((item) => item.shortname === 'rifle.ak')).toBe(true);
    expect(searchRustItems('5.56').some((item) => item.shortname === 'ammo.rifle')).toBe(true);
    expect(searchRustItems('Ammo').some((item) => item.shortname === 'ammo.rifle')).toBe(true);
    expect(searchRustItems('BANDAGE').some((item) => item.shortname === 'bandage')).toBe(true);
  });

  it('prioritises shortname start, then shortname contains, then name', () => {
    const ranked = searchRustItems('rifle').map((item) => item.shortname);
    expect(ranked.indexOf('rifle.ak')).toBeLessThan(ranked.indexOf('rifle.bolt'));
    expect(ranked.indexOf('rifle.bolt')).toBeLessThan(ranked.indexOf('ammo.rifle'));
  });

  it('caps results at 25 and keeps exhaustive catalog information', () => {
    expect(searchRustItems('').length).toBeLessThanOrEqual(25);
    expect(RUST_ITEMS.length).toBeGreaterThanOrEqual(500);
  });

  it('produces labels under 100 characters using the long dash separator', () => {
    const sample = searchRustItems('ammo').slice(0, 5);
    for (const item of sample) {
      const label = `${item.shortname} — ${item.name}`;
      expect(label.length).toBeLessThanOrEqual(100);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { parseKitInfo } from '../../src/modules/kit-builder/info-parser.js';

const SAMPLE = [
  '[main] [KITMANAGER] Kit Info',
  'Kit Name: [pvp1]',
  'ID: [0] Shortname: pistol.revolver Amount: [1] Condition: [1] Container: [Main]',
  'ID: [1] Shortname: ammo.pistol Amount: [100] Condition: [1] Container: [Main]',
].join('\n');

describe('kit info parser', () => {
  it('extracts kit name and per-item ID, shortname, amount, condition, container', () => {
    const parsed = parseKitInfo(SAMPLE)!;
    expect(parsed.kitName).toBe('pvp1');
    expect(parsed.items).toEqual([
      { id: '0', shortname: 'pistol.revolver', amount: 1, condition: 1, container: 'Main' },
      { id: '1', shortname: 'ammo.pistol', amount: 100, condition: 1, container: 'Main' },
    ]);
  });

  it('handles conditional values like 0.75 and Wear container', () => {
    const text = [
      'Kit Name: [armor]',
      'ID: [0] Shortname: metal.plate.torso Amount: [1] Condition: [0.75] Container: [Wear]',
    ].join('\n');
    const parsed = parseKitInfo(text)!;
    expect(parsed.items[0]).toEqual({
      id: '0',
      shortname: 'metal.plate.torso',
      amount: 1,
      condition: 0.75,
      container: 'Wear',
    });
  });

  it('returns null when no kit name is present', () => {
    expect(parseKitInfo('ID: [0] Shortname: rifle.ak Amount: [1] Condition: [1] Container: [Main]')).toBeNull();
    expect(parseKitInfo('')).toBeNull();
  });
});

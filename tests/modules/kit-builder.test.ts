import { describe, expect, it } from 'vitest';
import { RUST_ITEMS, searchRustItems } from '../../src/modules/kit-builder/item-catalog.js';
import {
  buildKitAddCommand,
  buildKitDeleteCommand,
  buildKitEditCommand,
  buildKitRemoveCommand,
  kitBuilderCommandData,
} from '../../src/modules/kit-builder/command.js';

describe('kit builder item catalog', () => {
  it('loads the confirmed Rust Console item catalog and searches names, descriptions, and shortnames', () => {
    expect(RUST_ITEMS).toHaveLength(571);
    expect(searchRustItems('AK').some((item) => item.shortname === 'rifle.ak')).toBe(true);
    expect(searchRustItems('5.56').some((item) => item.shortname === 'ammo.rifle')).toBe(true);
    expect(searchRustItems('mesa de trabajo nivel 3').some((item) => item.shortname === 'workbench3')).toBe(true);
    expect(RUST_ITEMS.some((item) => item.shortname === 'handcuffs')).toBe(true);
    expect(RUST_ITEMS.some((item) => item.shortname === 'boombox')).toBe(false);
  });
});

describe('kit builder RCE commands', () => {
  it('builds exact add/remove/delete/edit commands and escapes names', () => {
    expect(buildKitAddCommand('Arena', 'rifle.ak', 1, 0.75, 'Belt')).toBe(
      'kit add "Arena" "rifle.ak" 1 0.75 Belt',
    );
    expect(buildKitRemoveCommand('Arena', '3')).toBe('kit remove "Arena" "3"');
    expect(buildKitDeleteCommand('Arena')).toBe('kit delete "Arena"');
    expect(buildKitEditCommand('Arena', 'changename', 'Arena 2')).toBe(
      'kit edit "Arena" changename "Arena 2"',
    );
    expect(buildKitEditCommand('Arena', 'addgroup', 'vip')).toBe(
      'kit edit "Arena" addgroup "vip"',
    );
  });
});

describe('/kitbuilder Discord contract', () => {
  it('exposes every management operation with autocomplete selectors', () => {
    const json = kitBuilderCommandData as any;
    expect(json.options.map((sub: any) => sub.name)).toEqual([
      'list',
      'contents',
      'show',
      'create',
      'add-item',
      'remove-item',
      'delete',
      'rename',
      'add-group',
      'remove-group',
    ]);
    const options = json.options.flatMap((sub: any) => sub.options ?? []);
    for (const name of ['server', 'item', 'kit', 'item_id']) {
      const matching = options.filter((option: any) => option.name === name && option.autocomplete);
      expect(matching.length).toBeGreaterThan(0);
    }
  });

  it('lists remove-item required options before optional ones, with all three flagged as autocomplete', () => {
    const json = kitBuilderCommandData as any;
    const remove = json.options.find((sub: any) => sub.name === 'remove-item');
    expect(remove).toBeDefined();
    expect(remove.options.map((option: any) => option.name)).toEqual(['kit', 'server', 'item_id']);
    expect(remove.options[0].required).toBe(true);
    expect(remove.options[1].required).toBe(true);
    expect(remove.options[2].required).toBe(false);
    expect(remove.options.every((option: any) => option.autocomplete)).toBe(true);
  });
});

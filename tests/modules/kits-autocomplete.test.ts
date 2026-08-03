import { describe, expect, it } from 'vitest';
import {
  QUICK_CHAT_CATALOG,
} from '../../src/modules/kits/quickchat-catalog.js';
import {
  getQuickChatAutocompleteChoices,
} from '../../src/modules/kits/autocomplete.js';

describe('kit quickchat autocomplete', () => {
  it('returns every quickchat in a selected category', () => {
    const choices = getQuickChatAutocompleteChoices('', 'Need');
    const expected = QUICK_CHAT_CATALOG.filter((entry) => entry.category === 'Need');

    expect(choices).toHaveLength(expected.length);
    expect(choices.map((choice) => choice.value)).toEqual(
      expected.map((entry) => entry.enumName),
    );
  });

  it('does not retain a previously selected quickchat as a one-item filter', () => {
    const choices = getQuickChatAutocompleteChoices('NEED_Scrap', 'Need');

    expect(choices).toHaveLength(8);
    expect(choices.map((choice) => choice.value)).toContain('NEED_Food');
  });
});

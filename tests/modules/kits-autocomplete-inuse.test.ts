import { describe, expect, it } from 'vitest';
import { getQuickChatAutocompleteChoices } from '../../src/modules/kits/autocomplete.js';

describe('getQuickChatAutocompleteChoices with in-use markers', () => {
  it('marks every quickchat already registered on the given (guild, server)', () => {
    const choices = getQuickChatAutocompleteChoices('', 'Need', {
      guildId: 'g1',
      serverId: 's1',
      usedEnumNames: new Set(['NEED_Wood', 'NEED_Food']),
    });
    const wood = choices.find((c) => c.value === 'NEED_Wood');
    const scrap = choices.find((c) => c.value === 'NEED_Scrap');
    expect(wood?.name).toContain('·in use');
    expect(scrap?.name).not.toContain('·in use');
  });

  it('does not mark anything when usedEnumNames is empty', () => {
    const choices = getQuickChatAutocompleteChoices('', 'Need', {
      guildId: 'g1',
      serverId: 's1',
      usedEnumNames: new Set(),
    });
    expect(choices.every((c) => !c.name.includes('·in use'))).toBe(true);
  });

  it('still respects the query filter when adding markers', () => {
    const choices = getQuickChatAutocompleteChoices('food', 'Need', {
      guildId: 'g1',
      serverId: 's1',
      usedEnumNames: new Set(['NEED_Food']),
    });
    expect(choices).toHaveLength(1);
    expect(choices[0]?.value).toBe('NEED_Food');
    expect(choices[0]?.name).toContain('·in use');
  });
});
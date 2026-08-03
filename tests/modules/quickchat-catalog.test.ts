import { describe, expect, it } from 'vitest';
import { quickChatEnumFromWireMessage } from '../../src/modules/kits/quickchat-catalog.js';
import { wireKitsTrigger } from '../../src/modules/kits/trigger.js';

describe('quickChatEnumFromWireMessage', () => {
  it('maps the live NEED_Wood wire value to its configured enum', () => {
    expect(quickChatEnumFromWireMessage('d11_quick_chat_i_need_phrase_format wood')).toBe('NEED_Wood');
  });

  it('keeps an already canonical enum unchanged', () => {
    expect(quickChatEnumFromWireMessage('NEED_Wood')).toBe('NEED_Wood');
  });
});

describe('kits quickchat event wiring', () => {
  it('subscribes to the actual rce.js event name', () => {
    let eventName = '';
    wireKitsTrigger({
      guildId: 'g',
      serverId: 's',
      rce: { on: (name) => { eventName = name; } },
    });
    expect(eventName).toBe('quickChat');
  });
});

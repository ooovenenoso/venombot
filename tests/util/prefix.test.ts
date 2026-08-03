import { describe, it, expect } from 'vitest';
import { parseSenderMessage } from '~/util/prefix.js';

describe('parseSenderMessage', () => {
  it('parses valid prefix + command', () => {
    expect(parseSenderMessage('prod say hola')).toEqual({ serverId: 'prod', command: 'say hola' });
  });
  it('parses multi-word command with quoted args', () => {
    expect(parseSenderMessage('test-bed kick "Player One"')).toEqual({
      serverId: 'test-bed',
      command: 'kick "Player One"',
    });
  });
  it('rejects empty message', () => {
    expect(parseSenderMessage('')).toBeNull();
    expect(parseSenderMessage('   ')).toBeNull();
  });
  it('rejects message without space', () => {
    expect(parseSenderMessage('just-an-id')).toBeNull();
  });
  it('rejects identifier with invalid chars', () => {
    // uppercase is now case-insensitive (normalized to lowercase)
    expect(parseSenderMessage('PROD say hola')).toEqual({
      serverId: 'prod',
      command: 'say hola',
    });
    // colon is no longer allowed — the identifier split is reserved for
    // the internal <guildId>:<serverId> format used by rce.js
    expect(parseSenderMessage('a:b say hola')).toBeNull();
    // brackets and angles are stripped before validation
    expect(parseSenderMessage('[prod] say hola')).toEqual({
      serverId: 'prod',
      command: 'say hola',
    });
    expect(parseSenderMessage('<prod> say hola')).toEqual({
      serverId: 'prod',
      command: 'say hola',
    });
  });
});
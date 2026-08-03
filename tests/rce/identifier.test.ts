import { describe, it, expect } from 'vitest';
import {
  buildIdentifier,
  parseIdentifier,
  serverIdFromIdentifier,
  guildIdFromIdentifier,
} from '~/rce/identifier.js';

describe('identifier', () => {
  it('builds <guildId>:<serverId>', () => {
    expect(buildIdentifier('123', 'prod')).toBe('123:prod');
  });

  it('parses back to tuple', () => {
    const [g, s] = parseIdentifier('123:prod');
    expect(g).toBe('123');
    expect(s).toBe('prod');
  });

  it('rejects empty parts', () => {
    expect(() => buildIdentifier('', 'prod')).toThrow();
    expect(() => buildIdentifier('123', '')).toThrow();
  });

  it('rejects parts containing colon', () => {
    expect(() => buildIdentifier('12:3', 'prod')).toThrow();
  });

  it('extracts serverId from a full identifier', () => {
    expect(serverIdFromIdentifier('999:test-bed')).toBe('test-bed');
    expect(guildIdFromIdentifier('999:test-bed')).toBe('999');
  });

  it('parseIdentifier throws on invalid shape', () => {
    expect(() => parseIdentifier('nocolon')).toThrow();
    expect(() => parseIdentifier('a:b:c')).toThrow();
    expect(() => parseIdentifier(':prod')).toThrow();
    expect(() => parseIdentifier('123:')).toThrow();
  });
});
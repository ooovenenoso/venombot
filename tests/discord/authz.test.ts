import { describe, it, expect } from 'vitest';
import { hasAnyRole } from '~/discord/authz.js';

const mkMember = (ids: string[]) => ({ roles: { cache: new Map(ids.map((id) => [id, { id }])) } }) as any;

describe('hasAnyRole', () => {
  it('true if member has any matching role', () => {
    expect(hasAnyRole(mkMember(['1', '2']), ['2', '3'])).toBe(true);
  });
  it('false if no overlap', () => {
    expect(hasAnyRole(mkMember(['1']), ['2', '3'])).toBe(false);
  });
  it('empty role list = true (caller decides)', () => {
    expect(hasAnyRole(mkMember([]), [])).toBe(true);
  });
});
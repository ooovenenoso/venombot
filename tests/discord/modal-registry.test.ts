import { describe, it, expect } from 'vitest';
import { ModalRegistry } from '~/discord/modal-registry.js';

describe('ModalRegistry', () => {
  it('dispatches by customId prefix', async () => {
    const reg = new ModalRegistry();
    let called = 0;
    reg.register('server-add', async () => { called++; });
    await reg.dispatch({ customId: 'server-add:guild-123' } as any);
    expect(called).toBe(1);
  });

  it('throws on unknown prefix', async () => {
    const reg = new ModalRegistry();
    await expect(reg.dispatch({ customId: 'unknown:foo' } as any)).rejects.toThrow(/no handler/);
  });

  it('registers multiple prefixes independently', async () => {
    const reg = new ModalRegistry();
    let a = 0; let b = 0;
    reg.register('a', async () => { a++; });
    reg.register('b', async () => { b++; });
    await reg.dispatch({ customId: 'a:x' } as any);
    await reg.dispatch({ customId: 'b:y' } as any);
    expect(a).toBe(1);
    expect(b).toBe(1);
  });

  it('matches the full registered prefix even when it contains a colon (regression: agent_support:request:<serverId>)', async () => {
    const reg = new ModalRegistry();
    let called = 0;
    reg.register('agent_support:request', async () => { called++; });
    await reg.dispatch({ customId: 'agent_support:request:main' } as any);
    expect(called).toBe(1);
  });

  it('picks the longest matching prefix when one is a prefix of another', async () => {
    const reg = new ModalRegistry();
    let specific = 0; let general = 0;
    reg.register('agent', async () => { general++; });
    reg.register('agent_support:request', async () => { specific++; });
    await reg.dispatch({ customId: 'agent_support:request:main' } as any);
    expect(specific).toBe(1);
    expect(general).toBe(0);
    // The shorter prefix should still match when the customId doesn't contain the longer one.
    await reg.dispatch({ customId: 'agent:foo' } as any);
    expect(general).toBe(1);
  });

  it('matches an exact customId with no trailing colon', async () => {
    const reg = new ModalRegistry();
    let called = 0;
    reg.register('static-modal', async () => { called++; });
    await reg.dispatch({ customId: 'static-modal' } as any);
    expect(called).toBe(1);
  });
});

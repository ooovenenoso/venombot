/**
 * Tests for the two-stream command queue.
 *
 * The critical guarantee the user asked for: only `say` and
 * `global.say` commands honour the 3500ms gap; everything else
 * (`server.save`, `entity.spawn`, `kick`, etc) goes through the
 * control stream with no artificial wait. This file pins that
 * behaviour so the policy can't silently regress.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const sent: Array<{ guildId: string; serverId: string; cmd: string; at: number }> = [];

vi.mock('~/rce/bridge.js', () => ({
  rce: {
    sendCommand: async (guildId: string, serverId: string, cmd: string) => {
      sent.push({ guildId, serverId, cmd, at: Date.now() });
      return 'ok';
    },
  },
}));

import {
  enqueueCommand,
  classifyCommand,
  __resetCommandQueueForTests,
  __setChatGapForTests,
  __waitForDrain,
} from '~/modules/command-queue.js';

const GUILD = '123456789012345678';
const SERVER = 'main';

beforeEach(() => {
  __resetCommandQueueForTests();
  sent.length = 0;
});

describe('classifyCommand', () => {
  it('routes say/global.say to chat; everything else to control', () => {
    expect(classifyCommand('say hello')).toBe('chat');
    expect(classifyCommand('global.say hello')).toBe('chat');
    expect(classifyCommand('say')).toBe('chat');
    expect(classifyCommand('global.say')).toBe('chat');
    expect(classifyCommand('  say  hello')).toBe('chat');
    expect(classifyCommand('sayhello')).toBe('control');
    expect(classifyCommand('server.save')).toBe('control');
    expect(classifyCommand('entity.spawn')).toBe('control');
    expect(classifyCommand('kick player')).toBe('control');
    expect(classifyCommand('global.savemoney')).toBe('control');
  });
});

describe('chat stream rate-limit', () => {
  it('honours the 3500ms gap between say commands on the same server', async () => {
    __setChatGapForTests(200); // tight for the test
    const t0 = Date.now();
    enqueueCommand({ guildId: GUILD, serverId: SERVER, cmd: 'say a' });
    enqueueCommand({ guildId: GUILD, serverId: SERVER, cmd: 'say b' });
    enqueueCommand({ guildId: GUILD, serverId: SERVER, cmd: 'say c' });

    await __waitForDrain(SERVER);

    expect(sent.map((s) => s.cmd)).toEqual(['say a', 'say b', 'say c']);
    const a = sent[0].at - t0;
    const b = sent[1].at - sent[0].at;
    const c = sent[2].at - sent[1].at;
    // Each gap is at least the configured 200ms (give a small
    // tolerance for timer jitter).
    expect(b).toBeGreaterThanOrEqual(180);
    expect(c).toBeGreaterThanOrEqual(180);
    expect(a).toBeGreaterThanOrEqual(0);
  });
});

describe('control stream — no artificial throttle', () => {
  it('sends control commands back-to-back with no gap', async () => {
    __setChatGapForTests(60_000); // would be very visible if it leaked here
    enqueueCommand({
      guildId: GUILD,
      serverId: SERVER,
      cmd: 'server.save',
    });
    enqueueCommand({
      guildId: GUILD,
      serverId: SERVER,
      cmd: 'entity.spawn stone',
    });
    enqueueCommand({
      guildId: GUILD,
      serverId: SERVER,
      cmd: 'kick cheater',
    });

    const t0 = Date.now();
    await __waitForDrain(SERVER);

    expect(sent.map((s) => s.cmd)).toEqual([
      'server.save',
      'entity.spawn stone',
      'kick cheater',
    ]);
    // All three back-to-back; total drain under 100ms regardless
    // of the 60s chat gap.
    const total = sent[sent.length - 1].at - t0;
    expect(total).toBeLessThan(500);
  });
});

describe('streams are independent', () => {
  it('chat gap does not delay a control command queued right after', async () => {
    __setChatGapForTests(500);
    const t0 = Date.now();
    enqueueCommand({
      guildId: GUILD,
      serverId: SERVER,
      cmd: 'say hi',
    });
    enqueueCommand({
      guildId: GUILD,
      serverId: SERVER,
      cmd: 'server.save',
    });
    await __waitForDrain(SERVER);

    // The `say` lands first. The `server.save` doesn't have to
    // wait for the 500ms chat gap.
    expect(sent.map((s) => s.cmd)).toEqual(['say hi', 'server.save']);
    const ctrlAfterChat = sent[1].at - sent[0].at;
    expect(ctrlAfterChat).toBeLessThan(200);
  });

  it('control in between does not reset the chat gap', async () => {
    __setChatGapForTests(450);
    // First chat command establishes chat.lastSentAt = T0.
    enqueueCommand({ guildId: GUILD, serverId: SERVER, cmd: 'say a' });
    // Control in between — chat.lastSentAt remains T0.
    enqueueCommand({ guildId: GUILD, serverId: SERVER, cmd: 'server.save' });
    // Second chat must wait the full chat gap from T0.
    enqueueCommand({ guildId: GUILD, serverId: SERVER, cmd: 'say b' });

    await __waitForDrain(SERVER);
    expect(sent.map((s) => s.cmd)).toEqual(['say a', 'server.save', 'say b']);

    // Control lands without being throttled by the 450ms chat gap.
    const controlAfterChat = sent[1].at - sent[0].at;
    expect(controlAfterChat).toBeLessThan(200);

    // Second chat waits the full chat gap after the previous chat.
    const chatAfterControl = sent[2].at - sent[0].at;
    expect(chatAfterControl).toBeGreaterThanOrEqual(450);
  });
});

/**
 * Tests for the scheduled-commands scheduler.
 *
 * Verifies:
 *   - isDue semantics (null, past, future).
 *   - tickOnce enqueues due commands verbatim through the queue.
 *   - tickOnce skips non-due and disabled rows.
 *   - Queue cap drops non-sendable commands.
 *   - The raw command_text is forwarded (not prefixed with `say`).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';

const sent: Array<{ guildId: string; serverId: string; cmd: string }> = [];

vi.mock('~/rce/bridge.js', () => ({
  rce: {
    sendCommand: async (guildId: string, serverId: string, cmd: string) => {
      sent.push({ guildId, serverId, cmd });
      return 'ok';
    },
  },
}));

import {
  insertScheduledCommand,
  patchScheduledCommand,
  getScheduledCommandById,
  markScheduledCommandSent,
} from '~/db/repositories/scheduled-commands.js';
import {
  __resetSayQueueForTests,
  __setMinGapForTests,
  __waitForDrain,
  __droppedTotal,
} from '~/modules/killfeed/say-queue.js';
import {
  isDue,
  tickOnce,
  __resetSchedulerForTests,
} from '~/modules/scheduled-commands/scheduler.js';
import type { Logger } from 'pino';

const GUILD = '123456789012345678';
const TEST_DB = '/tmp/rb-scheduled-cmd-scheduler-test.sqlite';

function freshDb(): void {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  getDatabase()
    .prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)')
    .run(GUILD, 'G');
}

const noopLog = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
  trace: () => undefined,
  fatal: () => undefined,
  child: () => noopLog,
  level: 'silent',
} as unknown as Logger;

beforeEach(() => {
  freshDb();
  __resetSayQueueForTests();
  __resetSchedulerForTests();
  __setMinGapForTests(0);
  sent.length = 0;
});

describe('isDue', () => {
  it('returns true when last_sent_at is null (first tick)', () => {
    const id = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'main',
      commandText: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    expect(isDue(getScheduledCommandById(id)!, Date.now())).toBe(true);
  });

  it('returns false inside the interval', () => {
    const id = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'main',
      commandText: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    markScheduledCommandSent(id);
    expect(isDue(getScheduledCommandById(id)!, Date.now() + 60_000)).toBe(false);
  });

  it('returns true when the interval has elapsed', () => {
    const id = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'main',
      commandText: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    markScheduledCommandSent(id);
    expect(
      isDue(getScheduledCommandById(id)!, Date.now() + 6 * 60_000),
    ).toBe(true);
  });
});

describe('tickOnce', () => {
  it('enqueues a never-sent row verbatim', async () => {
    insertScheduledCommand({
      guildId: GUILD,
      serverId: 'main',
      commandText: 'global.say <color=red>hi</color>',
      intervalMin: 5,
      createdBy: 'u',
    });
    await tickOnce(noopLog);
    await __waitForDrain('main');
    expect(sent).toHaveLength(1);
    expect(sent[0].cmd).toBe('global.say <color=red>hi</color>');
  });

  it('forwards raw command (no `say ` prefix added)', async () => {
    insertScheduledCommand({
      guildId: GUILD,
      serverId: 'main',
      commandText: 'server.save',
      intervalMin: 5,
      createdBy: 'u',
    });
    await tickOnce(noopLog);
    await __waitForDrain('main');
    expect(sent[0].cmd).toBe('server.save'); // no transformation
  });

  it('skips rows whose interval has not elapsed', async () => {
    const id = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'main',
      commandText: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    markScheduledCommandSent(id); // last_sent_at = now
    await tickOnce(noopLog);
    await __waitForDrain('main');
    expect(sent).toHaveLength(0);
  });

  it('skips disabled rows', async () => {
    const id = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'main',
      commandText: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    patchScheduledCommand(id, { enabled: false });
    await tickOnce(noopLog);
    await __waitForDrain('main');
    expect(sent).toHaveLength(0);
  });

  it('marks the row sent after a successful enqueue', async () => {
    const id = insertScheduledCommand({
      guildId: GUILD,
      serverId: 'main',
      commandText: 'x',
      intervalMin: 5,
      createdBy: 'u',
    });
    expect(getScheduledCommandById(id)?.lastSentAt).toBeNull();
    await tickOnce(noopLog);
    await __waitForDrain('main');
    expect(getScheduledCommandById(id)?.lastSentAt).not.toBeNull();
  });

  it('respects drops when the queue is full (chat stream)', async () => {
    // Force the chat gap up so the processor paces slowly enough
    // that the 25-msg burst cannot drain before the test inspects
    // the queue.
    __setMinGapForTests(60_000);
    for (let i = 0; i < 25; i++) {
      insertScheduledCommand({
        guildId: GUILD,
        serverId: 'main',
        commandText: `say msg-${i}`,
        intervalMin: 1,
        createdBy: 'u',
      });
    }
    await tickOnce(noopLog);
    await new Promise((r) => setTimeout(r, 100));
    expect(sent.length).toBeLessThanOrEqual(10);
    expect(__droppedTotal('main')).toBeGreaterThanOrEqual(10);
  });

  it('handles multiple servers in one tick', async () => {
    insertScheduledCommand({
      guildId: GUILD,
      serverId: 'a',
      commandText: 'cmd-a',
      intervalMin: 1,
      createdBy: 'u',
    });
    insertScheduledCommand({
      guildId: GUILD,
      serverId: 'b',
      commandText: 'cmd-b',
      intervalMin: 1,
      createdBy: 'u',
    });
    await tickOnce(noopLog);
    await __waitForDrain('a');
    await __waitForDrain('b');
    expect(sent).toHaveLength(2);
    expect(sent.map((s) => s.cmd).sort()).toEqual(['cmd-a', 'cmd-b']);
  });
});

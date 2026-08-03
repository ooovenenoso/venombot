/**
 * Tests for the broadcast scheduler.
 *
 * Covers:
 *   - isDue returns true on rows with last_sent_at = null.
 *   - isDue respects the interval — returns true after the threshold,
 *     false before.
 *   - tickOnce enqueues due broadcasts via the shared say-queue.
 *   - tickOnce skips non-due broadcasts.
 *   - tickOnce skips disabled broadcasts.
 *   - The bot can have many broadcasts; only the ones due fire.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';

// Mock the rce bridge so the queue's `rce.sendCommand(...)` doesn't
// try to hit a real gameserver. Must be declared BEFORE the modules
// that import it (say-queue, scheduler) so vitest can hoist it.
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
  insertBroadcast,
  patchBroadcast,
  markBroadcastSent,
  getBroadcastById,
} from '~/db/repositories/broadcasts.js';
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
} from '~/modules/broadcast/scheduler.js';
import type { Logger } from 'pino';

const GUILD = '123456789012345678';
const TEST_DB = '/tmp/rb-broadcast-scheduler-test.sqlite';
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _vi = (await import('vitest')).vi;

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
  __setMinGapForTests(0); // tests don't need rate-limit spacing
  sent.length = 0;
});

describe('isDue', () => {
  it('returns true when last_sent_at is null (first tick)', () => {
    const id = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'm',
      intervalMin: 5,
      createdBy: 'u',
    });
    const row = getBroadcastById(id)!;
    expect(isDue(row, Date.now())).toBe(true);
  });

  it('returns false when less than interval_min has elapsed', () => {
    const id = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'm',
      intervalMin: 5,
      createdBy: 'u',
    });
    markBroadcastSent(id); // sets last_sent_at = now
    const row = getBroadcastById(id)!;
    expect(isDue(row, Date.now() + 60_000)).toBe(false); // 1 min later, interval 5
  });

  it('returns true when the interval has elapsed', () => {
    const id = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'm',
      intervalMin: 5,
      createdBy: 'u',
    });
    markBroadcastSent(id); // last_sent_at = now
    const row = getBroadcastById(id)!;
    // 6 minutes later
    expect(isDue(row, Date.now() + 6 * 60_000)).toBe(true);
  });
});

describe('tickOnce', () => {
  it('enqueues a never-sent broadcast on first tick', async () => {
    insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'first',
      intervalMin: 5,
      createdBy: 'u',
    });
    await tickOnce(noopLog);
    await __waitForDrain('main');
    expect(sent).toHaveLength(1);
    expect(sent[0].cmd).toBe('say first');
  });

  it('skips broadcasts whose interval has not elapsed', async () => {
    const id = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'm',
      intervalMin: 5,
      createdBy: 'u',
    });
    markBroadcastSent(id); // last_sent_at = now
    await tickOnce(noopLog);
    await __waitForDrain('main');
    expect(sent).toHaveLength(0);
  });

  it('skips disabled broadcasts', async () => {
    const id = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'm',
      intervalMin: 5,
      createdBy: 'u',
    });
    patchBroadcast(id, { enabled: false });
    await tickOnce(noopLog);
    await __waitForDrain('main');
    expect(sent).toHaveLength(0);
  });

  it('marks the row sent after a successful enqueue', async () => {
    const id = insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'm',
      intervalMin: 5,
      createdBy: 'u',
    });
    expect(getBroadcastById(id)?.lastSentAt).toBeNull();
    await tickOnce(noopLog);
    await __waitForDrain('main');
    expect(getBroadcastById(id)?.lastSentAt).not.toBeNull();
  });

  it('broadcasts multiple due messages in one tick', async () => {
    insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'm1',
      intervalMin: 1,
      createdBy: 'u',
    });
    insertBroadcast({
      guildId: GUILD,
      serverId: 'main',
      message: 'm2',
      intervalMin: 1,
      createdBy: 'u',
    });
    insertBroadcast({
      guildId: GUILD,
      serverId: 'wipe-island',
      message: 'm3',
      intervalMin: 1,
      createdBy: 'u',
    });
    await tickOnce(noopLog);
    await __waitForDrain('main');
    await __waitForDrain('wipe-island');
    expect(sent).toHaveLength(3);
    // All three messages should be present (order may vary across
    // servers because each has its own queue).
    expect(sent.map((s) => s.cmd).sort()).toEqual(['say m1', 'say m2', 'say m3']);
  });

  it('respects drops when the queue is full (queue cap)', async () => {
    // Queue cap is 10. Enqueue 25 broadcasts with the queue paused
    // by setting a huge gap. Only 10 should land in sentCmds.
    __setMinGapForTests(60_000);
    for (let i = 0; i < 25; i++) {
      insertBroadcast({
        guildId: GUILD,
        serverId: 'main',
        message: `m${i}`,
        intervalMin: 1,
        createdBy: 'u',
      });
    }
    await tickOnce(noopLog);
    await new Promise((r) => setTimeout(r, 100));
    // The first send was in flight; remaining 24 hit the cap. The
    // exact sent count is bounded by cap, not by what we asked.
    expect(sent.length).toBeLessThanOrEqual(10);
    expect(__droppedTotal('main')).toBeGreaterThanOrEqual(10);
  });
});

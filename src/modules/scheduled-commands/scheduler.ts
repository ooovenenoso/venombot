/**
 * Scheduled-commands scheduler.
 *
 * Mirrors `src/modules/broadcast/scheduler.ts` exactly, but the
 * payload sent through the queue is the raw `command_text` from
 * the row instead of a derived `say <message>` line.
 *
 * The queue is `src/modules/command-queue.ts`, which classifies
 * each command on enqueue and uses a different rate-limit policy
 * per stream:
 *   - `say` / `global.say` → chat stream, 3500ms gap.
 *   - everything else       → control stream, no gap.
 * Mirroring the gameserver's actual behaviour means control
 * commands (e.g. `server.save`, `entity.spawn`) flow through
 * without being artificially slowed down by an unrelated chat
 * command that just landed.
 */
import type { Logger } from 'pino';
import type { Client } from 'discord.js';
import {
  getActiveScheduledCommands,
  markScheduledCommandSent,
  type ScheduledCommandRow,
} from '../../db/repositories/scheduled-commands.js';
import { enqueueCommand } from '../command-queue.js';

const TICK_MS = 30_000;

let timer: ReturnType<typeof setInterval> | null = null;
let currentLog: Logger | null = null;

export type SchedulerOptions = {
  tickMs?: number;
  now?: () => number;
};

let opts: SchedulerOptions = {};

export function startScheduler(
  _ctx: { client: Client },
  _rce: unknown,
  log: Logger,
  options: SchedulerOptions = {},
): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  opts = options;
  currentLog = log;
  const tickMs = opts.tickMs ?? TICK_MS;
  timer = setInterval(() => {
    void tickOnce(log);
  }, tickMs);
  if (typeof timer.unref === 'function') timer.unref();
  log.info({ tickMs }, 'scheduled-commands scheduler started');
}

export function stopScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  currentLog?.info('scheduled-commands scheduler stopped');
}

export function __resetSchedulerForTests(): void {
  stopScheduler();
  opts = {};
  currentLog = null;
}

export async function tickOnce(
  log: Logger = currentLog ?? mkNoopLog(),
): Promise<void> {
  const now = (opts.now ?? Date.now)();
  let rows: ScheduledCommandRow[];
  try {
    rows = getActiveScheduledCommands();
  } catch (e) {
    log.warn(
      { err: e },
      'scheduled-commands scheduler: failed to read active rows',
    );
    return;
  }
  for (const row of rows) {
    if (!isDue(row, now)) continue;
    // The command_text is opaque — we forward it as-is. No prefix
    // is added (so the operator can use say, global.say, server.*,
    // entity.spawn, etc). The queue's command-queue classifies
    // the cmd on enqueue: chat commands honour the 3500ms gap,
    // control commands don't.
    enqueueCommand({
      guildId: row.guildId,
      serverId: row.serverId,
      cmd: row.commandText,
    });
    markScheduledCommandSent(row.id);
    log.info(
      {
        id: row.id,
        serverId: row.serverId,
        intervalMin: row.intervalMin,
        cmd: row.commandText.slice(0, 80),
      },
      'scheduled-commands scheduler: enqueued command',
    );
  }
}

export function isDue(row: ScheduledCommandRow, now: number): boolean {
  if (row.lastSentAt === null) return true;
  const elapsedMin = (now - row.lastSentAt) / 60_000;
  return elapsedMin >= row.intervalMin;
}

function mkNoopLog(): Logger {
  const noop = () => undefined;
  const stub: unknown = {
    info: noop,
    warn: noop,
    error: noop,
    debug: noop,
    trace: noop,
    fatal: noop,
    child: () => stub,
    level: 'silent',
  };
  return stub as Logger;
}

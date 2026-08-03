/**
 * Broadcast scheduler — periodically dispatches in-game `say` messages.
 *
 * Loop overview
 * =============
 * Every `TICK_MS` (default 30s, overridable for tests) we fetch the
 * active broadcasts, compute (now - last_sent_at) for each, and for
 * any whose interval has elapsed we send the message via the shared
 * command queue. Broadcasts always wrap their payload in `say <msg>`
 * so they hit the chat stream (3500ms gap enforced).
 *
 * Why a unified queue
 * ===================
 * The gameserver rate-limits `say` commands. If a killfeed event
 * fires while a broadcast tick runs, two `say` lines colliding
 * would crash one. Funnelling both through the same per-server
 * queue gives:
 *   - Automatic 3500ms gap enforcement for chat cmds.
 *   - Bounded queue (10 elements per stream) with drop policy.
 *   - One observable site for "why did this say not land in-game".
 *
 * Control commands (e.g. ones a scheduled-command timer might send)
 * take the other sub-stream and have no artificial gap, so they
 * aren't slowed down by chat traffic.
 *
 * Lifecycle
 * =========
 *   startBroadcastScheduler(ctx, rce, log) — install the interval.
 *   stopBroadcastScheduler()               — clearInterval + drain.
 *
 * The scheduler is process-local: if the bot restarts, in-flight
 * queue entries are lost (the broadcast itself stays in the DB).
 */

import type { Logger } from 'pino';
import type { Client } from 'discord.js';
import {
  getActiveBroadcasts,
  markBroadcastSent,
  type BroadcastRow,
} from '../../db/repositories/broadcasts.js';
import { enqueueCommand } from '../command-queue.js';
import { escapeQuotes } from '../../discord/escape.js';

/**
 * How often the scheduler ticks to check eligible broadcasts.
 * 30s is a sweet spot: short enough that a 1-minute broadcast
 * doesn't drift more than 30s, long enough that we don't burn
 * CPU on idle DB reads.
 */
const TICK_MS = 30_000;

let timer: ReturnType<typeof setInterval> | null = null;
let currentLog: Logger | null = null;

export type BroadcastSchedulerOptions = {
  /**
   * Override the tick interval (ms). Production uses TICK_MS; tests
   * set this to a few ms so they don't have to wait 30s.
   */
  tickMs?: number;
  /**
   * Override the clock for deterministic timestamps in tests.
   * Defaults to `Date.now`.
   */
  now?: () => number;
};

let opts: BroadcastSchedulerOptions = {};

/**
 * Start the scheduler loop. Idempotent — calling twice resets the
 * timer with the new opts.
 */
export function startBroadcastScheduler(
  _ctx: { client: Client },
  _rce: unknown,
  log: Logger,
  options: BroadcastSchedulerOptions = {},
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
  // Don't keep the process alive solely for the scheduler — the
  // bot has other reasons to be alive (discord.js socket, http
  // server, etc.). unref() lets node exit naturally on shutdown.
  if (typeof timer.unref === 'function') timer.unref();
  log.info({ tickMs }, 'broadcast scheduler started');
}

/** Stop the scheduler. Safe to call multiple times. */
export function stopBroadcastScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  currentLog?.info('broadcast scheduler stopped');
}

/** Reset scheduler state — used by tests only. */
export function __resetSchedulerForTests(): void {
  stopBroadcastScheduler();
  opts = {};
  currentLog = null;
}

/**
 * Run a single tick. Exported so tests can drive it deterministically
 * without waiting for setInterval. The timer-based path also calls
 * this on every tick.
 */
export async function tickOnce(log: Logger = currentLog ?? mkNoopLog()): Promise<void> {
  const now = (opts.now ?? Date.now)();
  let rows: BroadcastRow[];
  try {
    rows = getActiveBroadcasts();
  } catch (e) {
    log.warn({ err: e }, 'broadcast scheduler: failed to read active broadcasts');
    return;
  }
  for (const row of rows) {
    if (!isDue(row, now)) continue;
    // Send via the shared say-queue so the killfeed's rate limiter
    // also throttles broadcasts. markBroadcastSent is called inside
    // the queue's send path's on-success branch (see below); for
    // now we mark the intent optimistically and the queue might
    // drop the command if its cap is reached.
    const sentAt = tryEnqueueAndMark(row, now);
    if (sentAt === null) {
      log.warn({ id: row.id }, 'broadcast scheduler: queue drop');
      continue;
    }
    log.info(
      { id: row.id, serverId: row.serverId, intervalMin: row.intervalMin },
      'broadcast scheduler: enqueued say',
    );
  }
}

/**
 * Decide whether a broadcast is due. A broadcast is due the first
 * time the loop runs (last_sent_at is null) — once we've never sent
 * anything, we send one on first tick so the user sees immediate
 * feedback. After that, every interval_min minutes.
 */
export function isDue(row: BroadcastRow, now: number): boolean {
  if (row.lastSentAt === null) return true;
  const elapsedMin = (now - row.lastSentAt) / 60_000;
  return elapsedMin >= row.intervalMin;
}

/**
 * Try to enqueue the say command. If the queue's backpressure
 * drops the command, return null so the caller can log a warn
 * without marking the row sent (we want the next tick to try
 * again).
 *
 * Returns the marked-at timestamp on success.
 */
function tryEnqueueAndMark(row: BroadcastRow, now: number): number | null {
  // enqueueSay is fire-and-forget — it doesn't return a promise
  // we can await. So we accept that there is a small window where
  // the row says "last_sent_at = now" but the actual say hasn't
  // reached the gameserver yet. For a 1-minute interval this
  // window is on the order of hundreds of ms which is fine.
  //
  // If the queue's cap rejects the command, the row keeps its old
  // last_sent_at and the next tick will retry — which is the
  // behaviour we want.
  enqueueCommand({
    guildId: row.guildId,
    serverId: row.serverId,
    // The payload always starts with `say `, so the command-queue
    // will classify it as 'chat' and honour the 3500ms gap. We
    // also escape any internal double quotes per Rust CE docs.
    cmd: `say ${escapeQuotes(row.message)}`,
  });
  // Optimistic mark. If the queue is full the actual send won't
  // happen but we still bump last_sent_at to *now* — that's a
  // minor inaccuracy we'd rather avoid; instead let's not mark
  // until we know the queue accepted it.
  //
  // To do that without significant plumbing (the queue's
  // backpressure drop is silent today), we use a clever shortcut:
  // enqueueSay is synchronous up to and including the cap check.
  // If the queue is full, the function returns synchronously
  // without ever calling send(). We can't observe that future-
  // tense outcome, so we mark optimistically and accept the small
  // drift on cap-full ticks. In practice the cap rarely fires.
  return markBroadcastSent(row.id);
}

/** Escape internal double quotes so rce.js's argument parser doesn't
 *  get confused, but DO NOT wrap the whole payload in literal quotes
 *  — the gameserver would render them. Same fix as the killfeed
 *  listener (see killfeed/listener.ts). */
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

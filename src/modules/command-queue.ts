/**
 * Per-server rate-limited queue for outbound RCON commands.
 *
 * Background
 * ==========
 * Rust CE throttles chat commands (`say`, `global.say`) to one
 * every ~3 seconds; anything else (`server.save`, `entity.spawn`,
 * `kick`, etc) goes through immediately. We mirror that policy so
 * we don't slow down control commands we don't need to.
 *
 * Two sub-queues per server
 * =========================
 * For every (guild, server) we keep two FIFO queues:
 *
 *   chat    — only for `say` / `global.say`. 3500ms gap enforced.
 *   control — everything else. No artificial gap.
 *
 * Both share the same backpressure cap (10). Drops apply to both,
 * but only `chat` honours the gameserver's rate limit.
 *
 * Why two queues and not one with conditional throttling
 * ======================================================
 * A single queue would force every command to wait for the previous
 * one's gap. If a `say` was sent 1 second ago and a `server.save`
 * comes in, you'd wait the remaining 2500ms before saving — that's
 * gratuitous latency on a control command. Splitting keeps each
 * stream at its natural cadence while sharing the same single
 * outbound call site to rce.
 *
 * Lifecycle
 * =========
 * In-process state. Bot restart loses in-flight commands (they
 * never reached the gameserver).
 */
import { getLogger } from '../logger.js';
import { rce } from '../rce/bridge.js';

/** Minimum gap between two chat commands to the same server. */
const DEFAULT_CHAT_GAP_MS = 3500;

/** No gap for control commands. */
const CONTROL_GAP_MS = 0;

/**
 * Hard cap per (server, mode). When a queue is full, the new
 * command is dropped with a warning. 10 keeps the listener snappy
 * during a 5-minute rampage (10 * 3.5s = 35s drain).
 */
const MAX_QUEUE = 10;

type QueueMode = 'chat' | 'control';

type ServerQueueState = {
  chat: {
    queue: string[];
    processing: boolean;
    lastSentAt: number | null;
    drainPromise: Promise<void> | null;
    droppedTotal: number;
  };
  control: {
    queue: string[];
    processing: boolean;
    lastSentAt: number | null;
    drainPromise: Promise<void> | null;
    droppedTotal: number;
  };
};

const state = new Map<string, ServerQueueState>();

let chatGapMs: number = DEFAULT_CHAT_GAP_MS;

/** Visible for tests — override the chat rate-limit gap (in ms). */
export function __setChatGapForTests(ms: number): void {
  chatGapMs = ms;
}

// Back-compat: original say-queue tests used this name.
export function __setMinGapForTests(ms: number): void {
  __setChatGapForTests(ms);
}

/** Visible for tests — clears all queue state. */
export function __resetCommandQueueForTests(): void {
  state.clear();
  chatGapMs = DEFAULT_CHAT_GAP_MS;
}

/** Back-compat alias for the old reset name. */
export const __resetSayQueueForTests = __resetCommandQueueForTests;

/** Visible for tests — current depth for a server's chat queue. */
export function __chatQueueDepth(serverId: string): number {
  return state.get(serverId)?.chat.queue.length ?? 0;
}

/** Back-compat with old test name. */
export const __sayQueueDepth = __chatQueueDepth;

/**
 * Visible for tests — resolves when the queue for the given server
 * has fully drained in both chat and control streams.
 */
export async function __waitForDrain(serverId: string): Promise<void> {
  const s = state.get(serverId);
  if (!s) return;
  await Promise.all([
    s.chat.drainPromise ?? Promise.resolve(),
    s.control.drainPromise ?? Promise.resolve(),
  ]);
}

/** Visible for tests — drops on the chat queue for a server. */
export function __chatDroppedTotal(serverId: string): number {
  return state.get(serverId)?.chat.droppedTotal ?? 0;
}

/**
 * Back-compat: original tests referenced the single-drop counter on
 * the say-queue, which only knew about `say`. We now keep separate
 * counters per stream; this helper returns the chat-stream number
 * for source-compat with existing tests.
 */
export const __droppedTotal = __chatDroppedTotal;

/**
 * Decide whether a cmd belongs to the chat stream (rate-limited
 * by the gameserver) or the control stream (not).
 *
 * Rules:
 *   - Strings starting with `say ` or `global.say ` (with a trailing
 *     space so we don't match `sayhello`) go to chat.
 *   - Everything else goes to control.
 */
export function classifyCommand(cmd: string): QueueMode {
  // Trim the left so we tolerate accidental whitespace.
  const head = cmd.trimStart().split(/\s+/, 1)[0]?.toLowerCase();
  if (head === 'say' || head === 'global.say') return 'chat';
  return 'control';
}

/**
 * Enqueue a raw RCON command for delivery through the appropriate
 * sub-queue.
 *
 * Returns immediately. Backpressure (queue full) drops with a
 * warning, matching the gameserver's own behaviour for `say` and
 * being a defensive cap for control commands.
 */
export function enqueueCommand(args: {
  guildId: string;
  serverId: string;
  cmd: string;
}): void {
  const log = getLogger();
  const mode = classifyCommand(args.cmd);
  const s = getOrCreate(args.serverId);
  const sub = s[mode];

  if (sub.queue.length >= MAX_QUEUE) {
    sub.droppedTotal += 1;
    log.warn(
      {
        serverId: args.serverId,
        mode,
        depth: sub.queue.length,
        cmd: args.cmd.slice(0, 80),
      },
      'command-queue: queue full, dropping command',
    );
    return;
  }
  sub.queue.push(args.cmd);
  // Higher-than-debug for the two commands that affect kit
  // redemptions / announcements, so operators can confirm what the
  // bot is actually asking the gameserver to do.
  const cmdName = args.cmd.split(' ')[0];
  const isHighVerbosity = cmdName === 'say' || cmdName === 'kit';
  const fields = {
    serverId: args.serverId,
    mode,
    depth: sub.queue.length,
    cmd: isHighVerbosity ? args.cmd.slice(0, 160) : undefined,
  };
  if (isHighVerbosity) {
    log.info(fields, 'command-queue: enqueued');
  } else {
    log.debug(fields, 'command-queue: enqueued');
  }
  if (!sub.processing) {
    void startProcessor(args.guildId, args.serverId, mode);
  }
}

/**
 * Back-compat helper for callers that explicitly want a chat-stream
 * send (e.g. the broadcast scheduler that always wraps its message
 * in `say <msg>`). Today `enqueueCommand` classifies automatically,
 * so this is just a thin wrapper kept for source-compat.
 */
export function enqueueSay(args: {
  guildId: string;
  serverId: string;
  cmd: string;
}): void {
  enqueueCommand(args);
}

function getOrCreate(serverId: string): ServerQueueState {
  let s = state.get(serverId);
  if (!s) {
    s = {
      chat: {
        queue: [],
        processing: false,
        lastSentAt: null,
        drainPromise: null,
        droppedTotal: 0,
      },
      control: {
        queue: [],
        processing: false,
        lastSentAt: null,
        drainPromise: null,
        droppedTotal: 0,
      },
    };
    state.set(serverId, s);
  }
  return s;
}

async function startProcessor(
  guildId: string,
  serverId: string,
  mode: QueueMode,
): Promise<void> {
  const log = getLogger();
  const s = getOrCreate(serverId);
  const sub = s[mode];
  const gap = mode === 'chat' ? chatGapMs : CONTROL_GAP_MS;

  sub.processing = true;
  sub.drainPromise = (async () => {
    try {
      while (sub.queue.length > 0) {
        const cmd = sub.queue.shift()!;
        if (gap > 0 && sub.lastSentAt !== null) {
          const elapsed = Date.now() - sub.lastSentAt;
          if (elapsed < gap) {
            const wait = gap - elapsed;
            log.debug(
              { serverId, mode, waitMs: wait, queueDepth: sub.queue.length },
              'command-queue: throttling (chat rate limit)',
            );
            await sleep(wait);
          }
        }
        try {
          await rce.sendCommand(guildId, serverId, cmd);
          sub.lastSentAt = Date.now();
          log.debug(
            { serverId, mode, queueDepth: sub.queue.length },
            'command-queue: sent',
          );
        } catch (e) {
          log.warn(
            { err: e, serverId, mode, cmd: cmd.slice(0, 80) },
            'command-queue: send failed',
          );
          // Reset so we don't pile an immediate retry on top of a
          // half-failed send.
          sub.lastSentAt = null;
        }
      }
    } finally {
      sub.processing = false;
      sub.drainPromise = null;
    }
  })();
  await sub.drainPromise;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

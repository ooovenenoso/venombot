import { getLogger } from './logger.js';
import type { Client } from 'discord.js';
import type { Server } from 'node:http';

/**
 * Owns the shutdown sequence so index.ts stays a thin orchestrator.
 *
 * Why a module instead of inline closures:
 *   - Testable: we can call `runShutdown()` with mock handles and assert
 *     that steps run in the right order and are idempotent. The function
 *     returns an exit code instead of calling `process.exit()` itself so
 *     tests can call it without killing the test runner.
 *   - Reusable: anyone with access to the handles (e.g. an `/admin restart`
 *     future slash command) can trigger the same orderly path.
 *
 * Order is significant:
 *   1. Stop the watcher  ─► no new reconnect attempts queued during shutdown
 *   2. Stop health server ─► don't accept /debug/send during shutdown
 *   3. Destroy Discord    ─► stop processing new interactions/messages
 *   4. Destroy RCE        ─► send WS Close to every server (graceful RCE disconnect)
 *   5. Close database     ─► WAL checkpoint + file close
 *
 * A hard-timeout marks the result as `exitCode=1` if any step hangs. The
 * caller is responsible for translating that into `process.exit(1)`.
 *
 * Idempotency:
 *   - The first call to `runShutdown` runs the sequence and returns a result.
 *   - A second call while the first is still in flight returns the SAME result
 *     promise — it does NOT start a second shutdown sequence (which would
 *     double-stop the watcher, double-close the DB, etc.).
 *   - After the first call completes, a new call starts a fresh sequence.
 */
export interface ShutdownHandles {
  client: Client;
  healthServer: Server | null;
  stopWatcher: () => void | Promise<void>;
  destroyRce: () => void;
  closeDatabase: () => void;
  /** Optional pre-flight hook (e.g. flush audit batch). */
  preShutdown?: (sig: NodeJS.Signals) => Promise<void> | void;
}

export interface ShutdownOptions {
  /** Hard-kill timeout in ms (default 10000). */
  hardTimeoutMs?: number;
}

export interface ShutdownResult {
  /** 0 = clean, 1 = hard-timeout force-kill. Caller passes this to process.exit. */
  exitCode: 0 | 1;
  /** True if a step threw but we kept going. */
  partial: boolean;
  /** Per-step timings for the log. */
  steps: Array<{ name: string; ok: boolean; ms: number; err?: string }>;
}

interface InflightShutdown {
  result: Promise<ShutdownResult>;
}

// Module-level slot tracking the currently in-flight shutdown, if any.
let inflight: InflightShutdown | null = null;

export async function runShutdown(
  sig: NodeJS.Signals,
  handles: ShutdownHandles,
  options: ShutdownOptions = {},
): Promise<ShutdownResult> {
  const log = getLogger();

  // Idempotency: a second call returns the same in-flight result promise.
  if (inflight) {
    log.warn({ sig }, 'shutdown: signal received again, ignoring (already in progress)');
    return inflight.result;
  }

  const { hardTimeoutMs = 10_000 } = options;
  const t0 = Date.now();
  const steps: ShutdownResult['steps'] = [];
  let partial = false;

  log.info({ sig, hardTimeoutMs }, 'shutdown: starting graceful sequence');

  // Hard deadline: if any step hangs, mark the result as force-exit and
  // settle the result promise so callers unblock. The in-flight steps may
  // still be running in the background — that's the OS's job to clean up
  // once the caller calls process.exit.
  let forceExit = false;
  const hardTimer = setTimeout(() => {
    if (resultSettled) return; // IIFE already completed
    log.fatal({ ms: Date.now() - t0 }, 'shutdown: hard timeout reached');
    forceExit = true;
    log.info(
      { totalMs: Date.now() - t0, exitCode: 1, partial },
      'shutdown: complete (forced)',
    );
    settleOnce({ exitCode: 1, partial, steps });
  }, hardTimeoutMs);
  hardTimer.unref?.();

  const step = async (name: string, fn: () => void | Promise<void>) => {
    const ts = Date.now();
    try {
      await fn();
      steps.push({ name, ok: true, ms: Date.now() - ts });
      log.info({ step: name, ms: Date.now() - ts }, 'shutdown: step ok');
    } catch (e) {
      partial = true;
      const err = e instanceof Error ? e.message : String(e);
      steps.push({ name, ok: false, ms: Date.now() - ts, err });
      log.warn(
        { step: name, err, ms: Date.now() - ts },
        'shutdown: step failed (continuing)',
      );
    }
  };

  // Build the in-flight slot first, then run. This way, even if the very
  // first `await` inside the body yields control, the slot is set so a
  // second concurrent call can find it.
  let resolveResult!: (r: ShutdownResult) => void;
  let resultSettled = false;
  const resultPromise = new Promise<ShutdownResult>((resolve) => {
    resolveResult = resolve;
  });
  inflight = { result: resultPromise };

  const settleOnce = (result: ShutdownResult): void => {
    if (resultSettled) return;
    resultSettled = true;
    inflight = null;
    resolveResult(result);
  };

  // Run the actual sequence. The async IIFE never throws — every step's
  // error is caught and recorded in `steps`. So we can safely `await` it.
  (async (): Promise<void> => {
    try {
      // 0. Pre-flight hook (e.g. flush any in-memory audit batch).
      if (handles.preShutdown) {
        await step('pre', () => handles.preShutdown!(sig));
      }

      // 1. Stop the watcher — no new reconnect attempts during teardown.
      await step('watcher', () => handles.stopWatcher());

      // 2. Stop the health server so /debug/send stops accepting commands.
      if (handles.healthServer) {
        await step('health', () => {
          return new Promise<void>((resolve) => {
            const s = handles.healthServer!;
            s.close(() => resolve());
            // close() doesn't force existing connections; if a request is in
            // flight we let it finish, but we don't accept new ones.
            setTimeout(resolve, 500).unref?.();
          });
        });
      }

      // 3. Destroy Discord client — stops processing new interactions.
      await step('discord', async () => {
        await handles.client.destroy();
      });

      // 4. Destroy RCE — sends WS Close to every connected server.
      await step('rce', () => handles.destroyRce());

      // 5. Close database — WAL checkpoint + close file handles.
      await step('db', () => handles.closeDatabase());
    } finally {
      if (hardTimer) clearTimeout(hardTimer);
    }
  })()
    .catch((e) => {
      // Safety net — should not happen because every step catches its own
      // errors. If something escapes, log it and mark partial.
      partial = true;
      log.error({ err: e }, 'shutdown: unexpected error escaped from step runner');
    })
    .finally(() => {
      // Resolve the in-flight result promise so any second callers unblock.
      // If the hard-timer already settled, this is a no-op.
      const result: ShutdownResult = {
        exitCode: forceExit ? 1 : 0,
        partial,
        steps,
      };
      log.info(
        { totalMs: Date.now() - t0, exitCode: result.exitCode, partial },
        'shutdown: complete',
      );
      settleOnce(result);
    });

  return resultPromise;
}
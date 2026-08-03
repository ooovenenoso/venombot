import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runShutdown, type ShutdownHandles } from '~/lifecycle.js';
import type { Server } from 'node:http';
import { EventEmitter } from 'node:events';

/**
 * Flushes microtasks + immediate + a couple of macrotask turns so all the
 * `await` chains inside `runShutdown()` resolve before we assert.
 */
async function tick() {
  await new Promise<void>((r) => setImmediate(r));
  await new Promise<void>((r) => setTimeout(r, 0));
  await new Promise<void>((r) => setImmediate(r));
}

/**
 * Minimal Client stand-in. We only need .destroy(), which is the only method
 * the shutdown sequence calls on it.
 */
function fakeClient() {
  const c = new EventEmitter() as any;
  c.destroy = vi.fn().mockResolvedValue(undefined);
  return c;
}

function fakeHealthServer() {
  const s = {
    close: vi.fn((cb?: () => void) => {
      setImmediate(() => cb?.());
      return s;
    }),
  } as unknown as Server;
  return s;
}

function makeHandles(overrides: Partial<ShutdownHandles> = {}): {
  handles: ShutdownHandles;
  spies: {
    stopWatcher: ReturnType<typeof vi.fn>;
    destroyRce: ReturnType<typeof vi.fn>;
    closeDatabase: ReturnType<typeof vi.fn>;
    preShutdown: ReturnType<typeof vi.fn>;
    clientDestroy: ReturnType<typeof vi.fn>;
    healthClose: ReturnType<typeof vi.fn>;
  };
} {
  const stopWatcher = vi.fn();
  const destroyRce = vi.fn();
  const closeDatabase = vi.fn();
  const preShutdown = vi.fn();
  const client = fakeClient();
  const healthServer = fakeHealthServer();
  return {
    handles: {
      client,
      healthServer,
      stopWatcher,
      destroyRce,
      closeDatabase,
      preShutdown,
      ...overrides,
    },
    spies: {
      stopWatcher,
      destroyRce,
      closeDatabase,
      preShutdown,
      clientDestroy: client.destroy,
      healthClose: healthServer.close as unknown as ReturnType<typeof vi.fn>,
    },
  };
}

describe('lifecycle.runShutdown', () => {
  beforeEach(() => {
    // Reset the module-level `inflight` slot between tests by completing
    // any in-flight shutdown. The simplest way: import a fresh copy via
    // vi.resetModules? Not necessary because each test waits for the
    // previous shutdown to fully resolve before starting.
  });

  afterEach(() => {
    // No global mocks to restore in this file.
  });

  it('runs all steps in order: pre → watcher → health → discord → rce → db', async () => {
    const order: string[] = [];
    const { handles } = makeHandles({
      preShutdown: () => {
        order.push('pre');
      },
      stopWatcher: () => {
        order.push('watcher');
      },
    });
    (handles.client as any).destroy = async () => {
      order.push('discord');
    };
    (handles.healthServer as any).close = (cb: () => void) => {
      order.push('health');
      setImmediate(cb);
      return handles.healthServer;
    };
    handles.destroyRce = () => order.push('rce');
    handles.closeDatabase = () => order.push('db');

    const result = await runShutdown('SIGTERM', handles);
    expect(order).toEqual(['pre', 'watcher', 'health', 'discord', 'rce', 'db']);
    expect(result.exitCode).toBe(0);
    expect(result.partial).toBe(false);
    expect(result.steps.map((s) => s.name)).toEqual([
      'pre',
      'watcher',
      'health',
      'discord',
      'rce',
      'db',
    ]);
  });

  it('is idempotent: a second runShutdown during shutdown reuses the in-flight slot', async () => {
    // Use a preShutdown that blocks until we resolve it, so the first shutdown
    // is paused mid-flight when the second call lands.
    let release: () => void = () => {};
    const releasePromise = new Promise<void>((r) => {
      release = r;
    });
    const { handles, spies } = makeHandles({
      preShutdown: async () => {
        await releasePromise;
      },
    });
    const first = runShutdown('SIGTERM', handles);
    // Yield once so first's `inflight` slot is populated before second runs.
    await tick();
    const second = runShutdown('SIGINT', handles);
    // Release the preShutdown so first can finish.
    release();
    const [r1, r2] = await Promise.all([first, second]);
    // Both promises resolve to equivalent results.
    expect(r1.exitCode).toBe(0);
    expect(r2.exitCode).toBe(r1.exitCode);
    expect(r2.partial).toBe(r1.partial);
    // Each underlying handle was called exactly once (not twice).
    expect(spies.stopWatcher).toHaveBeenCalledTimes(1);
    expect(spies.destroyRce).toHaveBeenCalledTimes(1);
    expect(spies.closeDatabase).toHaveBeenCalledTimes(1);
    expect(spies.clientDestroy).toHaveBeenCalledTimes(1);
    expect(spies.healthClose).toHaveBeenCalledTimes(1);
  });

  it('skips pre-shutdown and health when not provided', async () => {
    const { handles, spies } = makeHandles({
      preShutdown: undefined,
      healthServer: null,
    });
    const result = await runShutdown('SIGTERM', handles);
    expect(result.exitCode).toBe(0);
    expect(result.partial).toBe(false);
    expect(spies.preShutdown).not.toHaveBeenCalled();
    expect(spies.healthClose).not.toHaveBeenCalled();
    expect(result.steps.map((s) => s.name)).toEqual([
      'watcher',
      'discord',
      'rce',
      'db',
    ]);
  });

  it('continues to the next step when one throws, marks partial=true', async () => {
    const order: string[] = [];
    const { handles } = makeHandles({
      preShutdown: () => {
        order.push('pre');
        throw new Error('pre exploded');
      },
      stopWatcher: () => {
        order.push('watcher');
      },
    });
    (handles.client as any).destroy = async () => {
      order.push('discord');
    };
    (handles.healthServer as any).close = (cb: () => void) => {
      order.push('health');
      setImmediate(cb);
      return handles.healthServer;
    };
    handles.destroyRce = () => order.push('rce');
    handles.closeDatabase = () => order.push('db');

    const result = await runShutdown('SIGTERM', handles);
    expect(order).toEqual(['pre', 'watcher', 'health', 'discord', 'rce', 'db']);
    expect(result.partial).toBe(true);
    // Still exit 0 — a partial failure is not a hard kill.
    expect(result.exitCode).toBe(0);
    const preStep = result.steps.find((s) => s.name === 'pre');
    expect(preStep?.ok).toBe(false);
    expect(preStep?.err).toContain('pre exploded');
  });

  it('returns exitCode=1 if a step hangs longer than hardTimeoutMs', async () => {
    const { handles } = makeHandles({
      // Watcher never resolves — simulates a hung step.
      stopWatcher: () => new Promise<void>(() => {}),
    });
    const result = await runShutdown('SIGTERM', handles, { hardTimeoutMs: 30 });
    expect(result.exitCode).toBe(1);
    // The watcher step ran but never completed, so it's not in `steps`.
    // What we DO see is the steps that fired before the watcher hung —
    // in this case, only `pre` if provided. We didn't provide pre, so
    // the watcher was the first step and it's still hanging.
    // The hard timer fired; we returned with exitCode=1.
  });

  it('calls every handle exactly once on a single shutdown', async () => {
    const { handles, spies } = makeHandles();
    await runShutdown('SIGTERM', handles);
    expect(spies.stopWatcher).toHaveBeenCalledTimes(1);
    expect(spies.destroyRce).toHaveBeenCalledTimes(1);
    expect(spies.closeDatabase).toHaveBeenCalledTimes(1);
    expect(spies.preShutdown).toHaveBeenCalledTimes(1);
    expect(spies.clientDestroy).toHaveBeenCalledTimes(1);
    expect(spies.healthClose).toHaveBeenCalledTimes(1);
  });

  it('passes the signal name to preShutdown', async () => {
    const preShutdown = vi.fn();
    const { handles } = makeHandles({ preShutdown });
    await runShutdown('SIGINT', handles);
    expect(preShutdown).toHaveBeenCalledWith('SIGINT');
  });
});
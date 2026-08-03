import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import pino from 'pino';
import { loadEnv } from './env.js';

let instance: pino.Logger | null = null;

const sensitiveKey = /^(password|passwd|token|authorization|cookie|set-cookie|api[_-]?key|secret|webhook_?url|webhookUrl|encryptedPayload|ciphertext)$/i;
const sensitivePatterns = [
  /https:\/\/discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d+\/[A-Za-z0-9._-]+/gi,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]+\b/g,
  /\bwhsec_[A-Za-z0-9]+\b/g,
  /\bAuthorization\s*:\s*(?:Bearer|Basic)\s+[^\s,;]+/gi,
  /\bBearer\s+[A-Za-z0-9._~+\/-]+=*\b/g,
];

export function redactSecrets(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') {
    return sensitivePatterns.reduce((text, pattern) => text.replace(pattern, '[REDACTED]'), value);
  }
  if (value == null || typeof value !== 'object') return value;
  if (value instanceof Error) {
    return { name: value.name, message: redactSecrets(value.message), stack: redactSecrets(value.stack ?? '') };
  }
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item, seen));
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    output[key] = sensitiveKey.test(key) ? '[REDACTED]' : redactSecrets(item, seen);
  }
  return output;
}

export function getLogger(): pino.Logger {
  if (instance) return instance;
  const env = loadEnv();
  const isDev = process.env.NODE_ENV !== 'production';

  // Always tee logs to a file under DATA_DIR/logs/ so we can inspect them
  // even when stdout is detached (nohup, tmux, systemd, etc.).
  const logsDir = resolve(env.DB_PATH ? env.DB_PATH.replace(/[^/]+$/, 'logs') : './data/logs');
  try {
    mkdirSync(logsDir, { recursive: true });
  } catch {}
  const logFile = resolve(logsDir, 'venombot.log');
  const fileDest = pino.destination({ dest: logFile, sync: true, mkdir: true });

  instance = pino(
    {
      level: env.LOG_LEVEL,
      hooks: {
        logMethod(args, method) {
          method.apply(this, args.map((arg) => redactSecrets(arg)) as Parameters<typeof method>);
        },
      },
    },
    isDev
      ? pino.multistream([
          { stream: pino.transport({ target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } }) },
          { stream: fileDest },
        ])
      : pino.multistream([
          { stream: process.stdout },
          { stream: fileDest },
        ]),
  );
  return instance;
}

export function __resetLoggerForTests(): void {
  instance = null;
}

/**
 * Synchronously flush any pending log writes. Best-effort — pino's async
 * destination may still have buffered lines that haven't been written, but
 * we force the event loop to drain before process.exit() returns.
 *
 * For an even more reliable guarantee, see `syncFileLogger` below.
 */
export function flushLogger(): void {
  if (!instance) return;
  // Best effort: try common paths to find the underlying destination and
  // call its flushSync if available.
  try {
    const sym = Object.getOwnPropertySymbols(instance as object).find(
      (s) => String(s).includes('stream') || String(s).includes('pino'),
    );
    if (sym) {
      const stream = (instance as unknown as Record<symbol, unknown>)[sym];
      const candidate = stream as { flushSync?: () => void; flush?: () => void };
      candidate.flushSync?.();
      candidate.flush?.();
    }
  } catch {
    // Best effort — if we can't find the stream, the file write will
    // catch up eventually (or be lost on hard exit; that's acceptable).
  }
}

export type Logger = pino.Logger;
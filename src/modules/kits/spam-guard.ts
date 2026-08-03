/**
 * In-memory rolling-window spam guard for kit redemptions.
 *
 * The DB cooldown is the coarse gate (configured per-rule). This
 * guard catches the abuse case where a player spams the same kit
 * quickchat many times per second. We do not want to write a row
 * per attempt, so we keep a sliding window of the last few
 * timestamps in memory.
 *
 * `MAX_PER_WINDOW` and `WINDOW_MS` are conservative defaults: 4
 * redemptions in 10 s. Anything beyond that is silenced (not
 * delivered and not announced).
 */

const MAX_PER_WINDOW = 4;
const WINDOW_MS = 10_000;

const perPlayerHistory = new Map<string, number[]>();

export type SpamCheckOptions = {
  /** Override window size in ms (mainly for tests). */
  windowMs?: number;
  /** Override max allowed events in the window. */
  max?: number;
  /** Explicit recent timestamps for the player (ms epoch). */
  history?: number[];
};

/**
 * Returns a human-readable reason if the current redemption would
 * exceed the spam budget, or null if it is allowed.
 *
 * The `+1` accounts for the current event: if 3 prior events
 * already happened in the window and this one would make 4, we
 * allow it; on the 5th, we silence.
 */
export function isSpammyKitRedemption(
  player: string,
  now: number,
  options: SpamCheckOptions = {},
): string | null {
  const windowMs = options.windowMs ?? WINDOW_MS;
  const max = options.max ?? MAX_PER_WINDOW;
  const history = options.history ?? perPlayerHistory.get(player) ?? [];
  const recent = history.filter((ts) => now - ts <= windowMs);
  // Allow up to `max` events total in the window, including this one.
  if (recent.length >= max) {
    return `too many kit redemptions in the last ${windowMs / 1000}s`;
  }
  recent.push(now);
  perPlayerHistory.set(player, recent);
  return null;
}

/** Test/operator hook to wipe the in-memory state. */
export function resetKitSpamHistory(): void {
  perPlayerHistory.clear();
  perPlayerLastCooldownAnnounce.clear();
}

// ─────────────────── cooldown-announce throttle ───────────────────

const COOLDOWN_ANNOUNCE_INTERVAL_MS = 60_000;
const perPlayerLastCooldownAnnounce = new Map<string, number>();

/**
 * True if we should still show the cooldown `say` to the player.
 * Limited to once per minute per player: spamming the same quickchat
 * would otherwise spam chat at the chat-stream throttle.
 */
export function shouldSendCooldownAnnouncement(
  player: string,
  now: number,
  options: { intervalMs?: number; last?: number } = {},
): boolean {
  const interval = options.intervalMs ?? COOLDOWN_ANNOUNCE_INTERVAL_MS;
  const last =
    options.last !== undefined
      ? options.last
      : perPlayerLastCooldownAnnounce.get(player) ?? 0;
  if (now - last < interval) return false;
  perPlayerLastCooldownAnnounce.set(player, now);
  return true;
}
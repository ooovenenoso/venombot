/**
 * Per-(guildId, actorId, action) throttle for audit records coming from
 * non-human senders (bots and webhooks). A burst of N commands in a
 * short window only produces 1 audit row + 1 webhook post; subsequent
 * ones are coalesced. Drops are logged at debug so you can see them.
 *
 * Why: when a webhook or bot fires a tight loop, audit_log would
 * otherwise grow unbounded and overwhelm the audit webhook. Human
 * senders do NOT go through this throttle — every action is recorded.
 */
const THROTTLE_MS = 1000;

type ThrottleKey = string; // `${guildId}|${actorId}|${action}`

const lastFireAt = new Map<ThrottleKey, number>();
let throttledCount = 0;

export function isAuditThrottled(
  guildId: string,
  actorId: string,
  action: string,
): boolean {
  const key: ThrottleKey = `${guildId}|${actorId}|${action}`;
  const now = Date.now();
  const last = lastFireAt.get(key);
  if (last !== undefined && now - last < THROTTLE_MS) {
    throttledCount++;
    return true;
  }
  lastFireAt.set(key, now);
  return false;
}

export function auditThrottleStats(): { throttled: number } {
  return { throttled: throttledCount };
}

export function __resetAuditThrottleForTests(): void {
  lastFireAt.clear();
  throttledCount = 0;
}

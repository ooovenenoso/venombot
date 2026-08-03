import { sendDiscordWebhook } from './webhook.js';
import { getDatabase } from '../db/connection.js';
import { resolveRuntimeWebhookUrl } from '../saas/webhook-secret-store.js';
import { getLogger } from '../logger.js';
import { recordAudit } from '../db/repositories/audit.js';
import { isAuditThrottled } from './audit-throttle.js';

export type AuditEvent = {
  guildId: string;
  /** Discord user snowflake. */
  actorId: string;
  /** Display tag (username#discriminator or new username) at time of action. */
  actorTag: string;
  action: string;
  target?: string;
  details?: string;
};

/**
 * Record an audit event in two places:
 *   1. The persistent `audit_log` table (queryable via `/admin audit`).
 *   2. The audit webhook in Discord (human-readable, real-time).
 *
 * Throttling: events from bots and webhooks (detected by an actorTag
 * prefix of `bot:` or `webhook:`) are coalesced by
 * (guildId, actorId, action) into 1 record per second. A burst of 100
 * `send.ok` events from a webhook produces 1 audit row and 1 webhook
 * post; the rest are dropped at debug log level. Human senders are
 * never throttled — every action is recorded.
 *
 * The DB write is best-effort: a failure there does NOT block the webhook
 * post because losing an audit message is worse than losing a Discord
 * notification. Both layers log errors independently.
 */
export async function postAudit(ev: AuditEvent): Promise<void> {
  const log = getLogger();

  // 1) Persistent record (always written, even for throttled events).
  try {
    recordAudit({
      guildId: ev.guildId,
      actorId: ev.actorId,
      actorTag: ev.actorTag,
      action: ev.action,
      target: ev.target ?? null,
      details: ev.details ?? null,
    });
  } catch (e) {
    log.error({ err: e, action: ev.action }, 'audit DB write failed');
  }

  // 2) Throttle non-human senders. The audit row is already written;
  // the throttle only suppresses the Discord webhook post so a flooding
  // webhook can't blast #audit with hundreds of identical messages.
  const isAutomation =
    ev.actorTag.startsWith('webhook:') || ev.actorTag.startsWith('bot:');
  if (isAutomation && isAuditThrottled(ev.guildId, ev.actorId, ev.action)) {
    log.debug(
      { guildId: ev.guildId, actorTag: ev.actorTag, action: ev.action },
      'audit throttled (automation sender, 1s window)',
    );
    return;
  }

  // 2) Discord webhook (existing behaviour).
  try {
    const webhookUrl = resolveRuntimeWebhookUrl(ev.guildId, 'audit');
    if (!webhookUrl) return;
    await sendDiscordWebhook(webhookUrl, {
      content: [
        `**${ev.action}**`,
        ev.target ? `target: \`${ev.target}\`` : null,
        ev.details ? `details: ${ev.details}` : null,
        `by: ${ev.actorTag} (${ev.actorId})`,
      ]
        .filter(Boolean)
        .join('\n'),
      username: 'VenomBot Audit',
    });
  } catch (e) {
    log.error({ err: e, action: ev.action }, 'audit post failed');
  }
}
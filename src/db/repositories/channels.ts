/**
 * Repository for the per-guild channels row (one per guild, primary key).
 * Holds the IDs of the bootstrap-created channels + webhooks:
 *   - admin-hub channel + audit webhook
 *   - console-receiver channel + console webhook
 *   - console-sender channel
 *   - killfeed channel + killfeed webhook (added in module 2)
 */
import { getDatabase } from '../connection.js';
import { ENCRYPTED_WEBHOOK_MARKER, persistRuntimeWebhookUrl, resolveRuntimeWebhookUrl } from '../../saas/webhook-secret-store.js';

export type ChannelsRow = {
  guildId: string;
  categoryId: string;
  adminHubId: string;
  consoleRecvId: string;
  consoleSendId: string;
  auditWebhookId: string;
  auditWebhookUrl: string;
  consoleWebhookId: string;
  consoleWebhookUrl: string;
  // Nullable — populated on first killfeed-admin enable for guilds that
  // didn't have these at bootstrap time.
  killfeedChannelId: string | null;
  killfeedWebhookId: string | null;
  killfeedWebhookUrl: string | null;
};

function rowFromDb(r: any): ChannelsRow {
  return {
    guildId: r.guild_id,
    categoryId: r.category_id,
    adminHubId: r.admin_hub_id,
    consoleRecvId: r.console_recv_id,
    consoleSendId: r.console_send_id,
    auditWebhookId: r.audit_webhook_id,
    auditWebhookUrl: resolveRuntimeWebhookUrl(r.guild_id, 'audit') ?? '',
    consoleWebhookId: r.console_webhook_id,
    consoleWebhookUrl: resolveRuntimeWebhookUrl(r.guild_id, 'console') ?? '',
    killfeedChannelId: r.killfeed_channel_id ?? null,
    killfeedWebhookId: r.killfeed_webhook_id ?? null,
    killfeedWebhookUrl: resolveRuntimeWebhookUrl(r.guild_id, 'killfeed'),
  };
}

/** Fetch the channels row for a guild, or null if the guild isn't bootstrapped. */
export function getChannelsRow(guildId: string): ChannelsRow | null {
  const r = getDatabase()
    .prepare('SELECT * FROM channels WHERE guild_id = ?')
    .get(guildId);
  return r ? rowFromDb(r) : null;
}

/**
 * Persist the killfeed channel + webhook IDs after the layout helper
 * creates them. Idempotent — re-calling with the same values is a no-op
 * (covers the case where the rows already exist and only need updating,
 * e.g. patch-on-boot for guilds that didn't have killfeed at bootstrap).
 */
export function setKillfeedLayout(
  guildId: string,
  layout: { channelId: string; webhookId: string; webhookUrl: string },
): void {
  const db = getDatabase();
  db.transaction(() => {
    const result = db.prepare(`
      UPDATE channels
         SET killfeed_channel_id = ?,
             killfeed_webhook_id = ?,
             killfeed_webhook_url = ?
       WHERE guild_id = ?
         AND killfeed_webhook_url IS NULL
    `).run(layout.channelId, layout.webhookId, ENCRYPTED_WEBHOOK_MARKER, guildId);
    if (result.changes > 0) persistRuntimeWebhookUrl(guildId, 'killfeed', layout.webhookUrl);
  })();
}

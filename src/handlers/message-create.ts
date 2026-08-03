import { Message } from 'discord.js';
import { parseSenderMessage } from '~/util/prefix.js';
import { getServer } from '~/db/repositories/servers.js';
import { memberHasAuthority } from '~/discord/authz.js';
import { rce } from '~/rce/bridge.js';
import { getDatabase } from '~/db/connection.js';
import { getLogger } from '~/logger.js';
import { postAudit } from '~/discord/audit.js';

/**
 * Sender channel handler. Runs for every message posted in any of the
 * guild's #console-sender channels.
 *
 * Sender types recognised:
 *   - Human (member present) → normal operator+ authz
 *   - Bot (author.bot)        → bypass authz, log as "bot sender"
 *   - Webhook (webhookId)     → bypass authz, log as "automation sender"
 *
 * No reaction is added to the sender message in any branch. This keeps the
 * handler zero-Discord-API-call on the message path so a webhook firing N
 * commands per second cannot push us into reaction-rate-limit territory.
 * The actual server response lands in #console-receiver as a real RCE
 * event (single source of truth, post-dedup), which is the user-visible
 * feedback.
 */
export async function onMessageCreate(message: Message): Promise<void> {
  const log = getLogger();
  if (!message.guildId) return;

  const db = getDatabase();
  const ch = db
    .prepare(
      'SELECT * FROM channels WHERE guild_id=? AND console_send_id=?',
    )
    .get(message.guildId, message.channelId) as any;

  if (!ch) {
    // Not a sender channel — ignore silently (could be any other guild channel).
    return;
  }

  // Classify the sender so the rest of the pipeline can branch on it.
  const senderKind: 'human' | 'bot' | 'webhook' = message.webhookId
    ? 'webhook'
    : message.author.bot
      ? 'bot'
      : 'human';

  log.info(
    {
      guildId: message.guildId,
      channelId: message.channelId,
      kind: senderKind,
      author: message.author.tag,
      content: message.content.slice(0, 200),
    },
    'message in console-sender',
  );

  // Authz: humans need operator+. Bots and webhooks are accepted as-is so
  // external automations can drive the bridge. If you need to lock a
  // webhook out of destructive commands, use /admin status to see what
  // it's sending and revoke channel access.
  if (senderKind === 'human') {
    if (!memberHasAuthority(message.guildId, message.member as any, 'operator')) {
      log.warn({ userId: message.author.id }, 'authz denied: not operator+');
      return;
    }
  } else {
    log.info(
      { kind: senderKind, authorId: message.author.id, webhookId: message.webhookId },
      'sender bypassed authz (non-human)',
    );
  }

  const parsed = parseSenderMessage(message.content);
  if (!parsed) {
    log.info({ content: message.content.slice(0, 100) }, 'unparseable: missing prefix');
    return;
  }
  log.info({ serverId: parsed.serverId, command: parsed.command }, 'parsed sender message');

  const server = getServer(message.guildId, parsed.serverId);
  if (!server) {
    log.warn({ serverId: parsed.serverId }, 'unknown serverId');
    return;
  }

  // Resolve the actor tag for audit + stats. Webhooks and bots get a
  // stable, type-prefixed identifier so they group nicely in /admin
  // status (e.g. "webhook:1234567890", "bot:SomeBot#1234").
  const actorTag =
    senderKind === 'webhook'
      ? `webhook:${message.webhookId}`
      : senderKind === 'bot'
        ? `bot:${message.author.tag}`
        : message.author.tag;

  // Send the RCON command. We do NOT post to #console-receiver from here —
  // the rce-event handler is the single source of truth for receiver output.
  // The actual server response will appear there as a real RCE event,
  // exactly once (post-dedup).
  try {
    const response = await rce.sendCommand(
      message.guildId,
      parsed.serverId,
      parsed.command,
    );
    log.info(
      {
        serverId: parsed.serverId,
        command: parsed.command,
        responseType: typeof response,
        hasResponse: !!response,
      },
      'rce.sendCommand returned',
    );

    // Audit the channel-based send. Same exclusion as send-modal: skip
    // `say` to avoid audit-table blowup from chat broadcasts.
    if (!parsed.command.trim().toLowerCase().startsWith('say ')) {
      await postAudit({
        guildId: message.guildId,
        actorId: message.author.id,
        actorTag,
        action: 'send.ok',
        target: parsed.serverId,
        details: parsed.command.slice(0, 500),
      }).catch(() => {});
    }
  } catch (e: any) {
    log.error(
      { err: e, guildId: message.guildId, serverId: parsed.serverId },
      'RCON send failed',
    );
    await postAudit({
      guildId: message.guildId,
      actorId: message.author.id,
      actorTag,
      action: 'send.failed',
      target: parsed.serverId,
      details: parsed.command.slice(0, 500),
    }).catch(() => {});
  }
}
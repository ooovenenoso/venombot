/**
 * The RCE PlayerKill listener. Wires the full killfeed pipeline:
 *
 *   1. Classify victim + killer (entity id via rce.js getKill, link via
 *      linked_accounts).
 *   2. Persist the row in the `killfeed` table — ALWAYS, regardless of
 *      optin or filters. The DB is the source of truth.
 *   3. If the per-server optin is enabled and the kill matches the
  *      pvp/pve filter:
  *        a. Send `say <text>` to the game server via RCE (if the
  *           server is connected and not muted). The gameserver
  *           reflects the rendered chat back as a Message event (in a
  *           JSON envelope with Channel/UserId/Username/Color/Time);
  *           that envelope is forwarded to #console-receiver as audit
  *           evidence that the command ran. Best-effort.
  *        b. Post a single enriched embed to the Discord
  *           #killfeed webhook via `channels.killfeed_webhook_url`.
  *           Best-effort.
 *
 * Errors at any step are caught and logged; they never propagate to
 * the rce.js event loop.
 */
import { sendDiscordWebhook } from '../../discord/webhook.js';
import { RCEEvent } from 'rce.js';
import { rce } from '../../rce/bridge.js';
import { resolveRuntimeWebhookUrl } from '../../saas/webhook-secret-store.js';
import { getDatabase } from '../../db/connection.js';
import { consumeWishGreedMark } from '../../db/repositories/i-wish.js';
import { getServer, isServerMuted } from '../../db/repositories/servers.js';
import type { Logger } from 'pino';
import type { ModuleContext } from '../index.js';
import { resolveParticipant } from './classifier.js';
import { insertKill, getEffectiveOptin } from './repository.js';
import { shouldForward } from './filter.js';
import { formatSayLine, formatKillEmbed } from './messages.js';
import {
  enqueueSay,
} from '../command-queue.js';
import { escapeQuotes } from '../../discord/escape.js';
import {
  applyDelta,
  buildPlayerKey,
  formatKd as formatKdRatio,
  getStats,
  type PlayerStatsRow,
} from '../../db/repositories/player-stats.js';

/**
 * The handler signature expected by the rce.js bridge. It must be
 * `void | Promise<void>` and accept a single payload argument.
 */
export type PlayerKillPayload = {
  server?: { identifier?: string };
  victim?: any;
  killer?: any;
};

export async function handlePlayerKill(
  ctx: ModuleContext,
  payload: PlayerKillPayload,
): Promise<void> {
  const log = ctx.log;
  try {
    const id = payload?.server?.identifier;
    if (!id) return;
    const [guildId, serverId] = id.split(':', 2);
    if (!guildId || !serverId) {
      log.warn({ id }, 'killfeed: malformed identifier');
      return;
    }

    const [victim, killer] = await Promise.all([
      resolveParticipant(guildId, serverId, payload.victim),
      resolveParticipant(guildId, serverId, payload.killer),
    ]);

    const greed = victim.type === 'Player' && Boolean(consumeWishGreedMark(guildId,serverId,victim.ign));

    // 1) Always persist.
    insertKill({
      guildId,
      serverId,
      killedAt: Date.now(),
      victimIgn: victim.ign,
      victimType: victim.type,
      victimId: victim.entityId,
      victimDiscordId: victim.discordId,
      victimDiscordTag: victim.discordTag,
      killerIgn: killer.ign,
      killerType: killer.type,
      killerId: killer.entityId,
      killerDiscordId: killer.discordId,
      killerDiscordTag: killer.discordTag,
    });

    // 2) Filter against per-server optin.
    const optin = getEffectiveOptin(guildId, serverId);
    if (!shouldForward(victim.type, killer.type, optin)) {
      return;
    }

    // 2b) Update K/D stats for PvP kills (only the killer gets a kill;
    // the victim always gets a death regardless of killer type). Stats
    // are session-scoped: they accumulate from the first kill we
    // observe. We pass the post-update ratio to formatSayLine /
    // formatKillEmbed so the chat + Discord embed can render it.
    const db = getDatabase();
    const nowMs = Date.now();
    let victimKd: string | null = null;
    let killerKd: string | null = null;
    let victimStats: PlayerStatsRow | null = null;
    let killerStats: PlayerStatsRow | null = null;

    // The victim always takes a death (+1 to deaths column).
    if (victim.type === 'Player') {
      const { playerKey, playerKind } = buildPlayerKey({
        steamId: victim.steamId,
        ign: victim.ign,
      });
      victimStats = applyDelta(db, {
        guildId,
        serverId,
        playerKey,
        playerKind,
        ign: victim.ign,
        killsDelta: 0,
        deathsDelta: 1,
        nowMs,
      });
    }

    // Only Player-vs-Player kills count as "kills" for the killer.
    // NPC/Entity/Natural kills don't bump killer.kills because they're
    // environmental, not PvP.
    if (killer.type === 'Player') {
      const { playerKey, playerKind } = buildPlayerKey({
        steamId: killer.steamId,
        ign: killer.ign,
      });
      killerStats = applyDelta(db, {
        guildId,
        serverId,
        playerKey,
        playerKind,
        ign: killer.ign,
        killsDelta: 1,
        deathsDelta: 0,
        nowMs,
      });
    }

    // Pass the post-update ratio to the formatters so the chat + Discord
    // embed can render it. The format is always one decimal (e.g.
    // "0.0", "1.0", "2.5"), even on the very first kill/death of
    // the session — a row of "0 kills / 1 death" rendering as "0.0"
    // is fine; we don't need to hide it.
    if (victimStats) victimKd = formatKdRatio(victimStats.kd_ratio);
    if (killerStats) killerKd = formatKdRatio(killerStats.kd_ratio);

    const sayText = formatSayLine({
      victim,
      killer,
      victimKd,
      killerKd,
      greed,
    });
    const killedAt = Date.now();
    // Resolve the human label for this server so the embed title shows
    // "example server · Kill" instead of just "Kill". Fall back to the raw
    // identifier if the row is missing (which shouldn't happen in
    // practice because the listener received the server reference
    // from the manager itself).
    const serverRow = getServer(guildId, serverId);
    const serverLabel = serverRow?.label ?? serverId;
    const embed = formatKillEmbed({
      victim,
      killer,
      serverId,
      serverLabel,
      killedAt,
      victimKd,
      killerKd,
      greed,
    });

    // 3a) Game server `say` — skip when muted or disconnected.
    if (!isServerMuted(guildId, serverId)) {
      const live = rce.getManager()?.getServers?.() ?? [];
      const isLive = (live as Array<{ identifier?: string }>).some(
        (s) => s.identifier === id,
      );
      if (isLive) {
        // The gameserver rate-limits `say` (and `global.say`) commands
        // — back-to-back sends within ~3s get rejected with "Please
        // wait". When the player racks up kills in quick succession,
        // the listener would otherwise fire several `say` lines in
        // the same tick and most would be dropped by the gameserver.
        //
        // We hand the command to say-queue which keeps one FIFO per
        // server identifier and ensures a minimum gap of 3.5s between
        // sends. The queue drops to a warn log instead of failing the
        // kill; the Discord embed is still posted regardless.
        //
        // NOTE: the gameserver does NOT want the message wrapped in
        // literal quotes. When the bot used `say "<msg>"` the gameserver
        // echoed `"<msg>"` back (including the quote characters) and the
        // chat rendered the quote marks literally. The correct shape is
        // `say <msg>` — bare tokens, with the gameserver splitting on
        // whitespace just like a shell would. Internal double quotes in
        // an IGN (e.g. `Bob "Bobby"`) are still escaped so they don't
        // confuse rce.js's argument parser.
        enqueueSay({
          guildId,
          serverId,
          cmd: `say ${escapeQuotes(sayText)}`,
        });
      } else {
        log.debug({ serverId, guildId }, 'killfeed: server offline, skipping say');
      }
    } else {
      log.debug({ serverId, guildId }, 'killfeed: server muted, skipping say');
    }

    // 3b) Discord #killfeed webhook (embed).
    const whUrl = resolveRuntimeWebhookUrl(guildId, 'killfeed');
    if (!whUrl) {
      // Either the guild hasn't bootstrapped yet (channels row missing)
      // or the killfeed layout hasn't been patched in. Either way, we
      // don't have a destination to post to — skip silently rather than
      // spam the console-receiver.
      log.debug({ guildId }, 'killfeed: no killfeed webhook for guild');
      return;
    }
    try {
      await sendDiscordWebhook(whUrl, {
        embeds: [embed],
        username: `${serverId} killfeed`,
      });
    } catch (e) {
      log.warn({ err: e, serverId, guildId }, 'killfeed: webhook failed');
    }
  } catch (e) {
    log.error({ err: e }, 'killfeed listener threw');
  }
}

/**
 * Register the listener on the rce bridge. Called by the module's
 * `register(ctx)`. Returns a teardown callback (currently unused but
 * useful for hot-reload in tests).
 */
export function wireKillfeedListener(
  ctx: ModuleContext,
  log: Logger,
): () => void {
  const handler = (payload: PlayerKillPayload) => handlePlayerKill(ctx, payload);
  ctx.rce.on(RCEEvent.PlayerKill, handler);
  log.debug('killfeed listener attached');
  return () => {
    // No rce.off() in the current bridge — leave this for future use.
  };
}

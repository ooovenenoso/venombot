import { RCEEvent } from 'rce.js';
import { sendDiscordWebhook } from '../discord/webhook.js';
import { rce } from '../rce/bridge.js';
import { resolveRuntimeWebhookUrl } from '../saas/webhook-secret-store.js';
import { getDatabase } from '../db/connection.js';
import {
  isServerMuted,
  setServerLastStatus,
} from '../db/repositories/servers.js';
import { getLogger } from '../logger.js';
import { serverIdFromIdentifier } from '../rce/identifier.js';

// Wire every RCE event the library exposes so that ANY line of console output
// (chat, joins, kills, saves, errors, vending machines, kits, teams, …) lands
// in the receiver channel with its identifier prefix.
const FORWARDED_EVENTS: string[] = [
  RCEEvent.Message,
  RCEEvent.ExecutingCommand,
  // PlayerKill is forwarded by the killfeed module, not here. The module
  // owns the persistent log + RCE `say` + receiver enrich, so this core
  // loop stays a dumb mirror. If you disable the killfeed module the
  // kill line won't appear at all — by design.
  RCEEvent.PlayerJoined,
  RCEEvent.PlayerLeft,
  RCEEvent.PlayerSuicide,
  RCEEvent.PlayerRespawned,
  RCEEvent.PlayerBanned,
  RCEEvent.PlayerUnbanned,
  RCEEvent.PlayerRoleAdd,
  RCEEvent.PlayerRoleRemove,
  RCEEvent.QuickChat,
  RCEEvent.VendingMachineName,
  RCEEvent.TeamCreated,
  RCEEvent.TeamJoin,
  RCEEvent.TeamLeave,
  RCEEvent.TeamInvite,
  RCEEvent.TeamInviteCancel,
  RCEEvent.TeamPromoted,
  RCEEvent.KitSpawn,
  RCEEvent.ItemSpawn,
  RCEEvent.NoteEdit,
  RCEEvent.EventStart,
  RCEEvent.ServerSaving,
  RCEEvent.ServerInfoUpdated,
  RCEEvent.PlayerListUpdated,
  RCEEvent.FrequencyGained,
  RCEEvent.FrequencyLost,
  // RCEEvent.Error is INTENTIONALLY excluded: those are transport-level
  // failures (WebSocket down, bad password, server reboot) handled by the
  // reconnect watcher. Forwarding them to the receiver would spam the user
  // with internal bot errors that the bot already handles automatically.
];

export function wireRceEventBridge(): void {
  const log = getLogger();
  const db = getDatabase();
  for (const ev of FORWARDED_EVENTS) {
    rce.on(ev, async (payload: any) => {
      try {
        const id = payload?.server?.identifier;
        if (!id) return;
        const serverId = serverIdFromIdentifier(id);
        const [guildId] = id.split(':', 2);  // identifier format is <guildId>:<serverId>

        // Pin the last-known state for ServerInfoUpdated BEFORE the mute
        // check. This is purely a DB write — it doesn't post anything to
        // Discord — so a muted server still accumulates a useful snapshot
        // for /admin status when it eventually comes back online.
        if (ev === RCEEvent.ServerInfoUpdated && payload.info) {
          try {
            setServerLastStatus(
              guildId,
              serverId,
              payload.info as Record<string, unknown>,
              Date.now(),
            );
          } catch (e) {
            log.warn(
              { err: e, serverId, guildId },
              'rce event: failed to persist last_status',
            );
          }
        }

        // Mute check happens BEFORE channel lookup so a muted server
        // doesn't even hit the DB twice. Manual /control and /send still
        // go through to RCE (muted only blocks the push pipeline).
        if (isServerMuted(guildId, serverId)) {
          log.debug({ serverId, guildId, ev }, 'rce event: suppressed (muted)');
          return;
        }
        log.info({ serverId, guildId, ev }, 'rce event: looking up channel');
        const consoleWebhookUrl = resolveRuntimeWebhookUrl(guildId, 'console');
        if (!consoleWebhookUrl) {
          log.warn({ guildId, identifier: id }, 'rce event: no channel webhook for guild');
          return;
        }
        log.info({ serverId, ev }, 'rce event: sending webhook');

        let text: string;
        if (ev === RCEEvent.Message) {
          text = String(payload.message ?? '').slice(0, 1800);
        } else if (ev === RCEEvent.ExecutingCommand) {
          text = `executing \`${String(payload.command ?? '').slice(0, 200)}\``;
        } else if (ev === RCEEvent.PlayerJoined) {
          text = `→ ${payload.player?.ign ?? '?'} joined`;
        } else if (ev === RCEEvent.PlayerLeft) {
          text = `← ${payload.player?.ign ?? '?'} left`;
        } else if (ev === RCEEvent.PlayerSuicide) {
          text = `☠ ${payload.player?.ign ?? '?'} committed suicide`;
        } else if (ev === RCEEvent.PlayerRespawned) {
          text = `↻ ${payload.player?.ign ?? '?'} respawned (${payload.platform ?? '?'})`;
        } else if (ev === RCEEvent.PlayerBanned) {
          text = `⛔ ${payload.player?.ign ?? '?'} banned${payload.admin ? ' by ' + payload.admin.ign : ''}`;
        } else if (ev === RCEEvent.PlayerUnbanned) {
          text = `✓ ${payload.player?.ign ?? '?'} unbanned`;
        } else if (ev === RCEEvent.PlayerRoleAdd) {
          text = `👑 ${payload.player?.ign ?? '?'} → role ${payload.role ?? '?'}`;
        } else if (ev === RCEEvent.PlayerRoleRemove) {
          text = `👤 ${payload.player?.ign ?? '?'} removed from ${payload.role ?? '?'}`;
        } else if (ev === RCEEvent.QuickChat) {
          text = `💬 ${payload.player?.ign ?? '?'}: ${payload.message ?? '?'}`;
        } else if (ev === RCEEvent.VendingMachineName) {
          text = `🏪 VendingMachine "${payload.oldName ?? ''}" → "${payload.newName ?? ''}" (${payload.player?.ign ?? '?'})`;
        } else if (ev === RCEEvent.EventStart) {
          text = `⚡ Event started: ${payload.event ?? '?'}${payload.special ? ' (special)' : ''}`;
        } else if (ev === RCEEvent.ServerSaving) {
          text = `💾 Server saving (${payload.entities ?? 0} entities)`;
        } else if (ev === RCEEvent.ServerInfoUpdated) {
          const i = payload.info ?? {};
          text = `ℹ ${i.Players ?? '?'}/${i.MaxPlayers ?? '?'} players · ${i.Map ?? '?'} · ${Math.round((i.Framerate ?? 0) * 10) / 10} fps`;
        } else if (ev === RCEEvent.KitSpawn) {
          text = `🎁 ${payload.player?.ign ?? '?'} spawned kit "${payload.kit ?? '?'}"`;
        } else if (ev === RCEEvent.ItemSpawn) {
          text = `📦 ${payload.player?.ign ?? '?'} spawned ${payload.quantity ?? 1}x ${payload.item ?? '?'}`;
        } else if (ev === RCEEvent.NoteEdit) {
          text = `📝 ${payload.player?.ign ?? '?'} edited a note`;
        } else if (ev === RCEEvent.TeamCreated) {
          text = `🤝 Team created`;
        } else if (ev === RCEEvent.TeamJoin) {
          text = `🤝 ${payload.player?.ign ?? '?'} joined team`;
        } else if (ev === RCEEvent.TeamLeave) {
          text = `🚪 ${payload.player?.ign ?? '?'} left team`;
        } else if (ev === RCEEvent.TeamInvite) {
          text = `✉ ${payload.player?.ign ?? '?'} invited to team`;
        } else if (ev === RCEEvent.TeamInviteCancel) {
          text = `✉❌ invite cancelled for ${payload.player?.ign ?? '?'}`;
        } else if (ev === RCEEvent.TeamPromoted) {
          text = `👑 Team promoted: ${payload.newOwner?.ign ?? '?'}`;
        } else if (ev === RCEEvent.PlayerListUpdated) {
          const p = payload.players?.length ?? 0;
          const joinedArr = payload.joined as Array<{ ign?: string }> | undefined;
          const leftArr = payload.left as Array<{ ign?: string }> | undefined;
          const j = joinedArr?.map((x) => x.ign).filter(Boolean).join(', ') ?? '';
          const l = leftArr?.map((x) => x.ign).filter(Boolean).join(', ') ?? '';
          text = `👥 players=${p}${j ? ` joined=${j}` : ''}${l ? ` left=${l}` : ''}`;
        } else if (ev === RCEEvent.FrequencyGained) {
          text = `📡 frequency ${payload.frequency} gained`;
        } else if (ev === RCEEvent.FrequencyLost) {
          text = `📡❌ frequency ${payload.frequency} lost`;
        } else {
          text = JSON.stringify(payload, (k, v) => (k === 'server' ? undefined : v)).slice(0, 1800);
        }

        await sendDiscordWebhook(consoleWebhookUrl, {
          content: `[${serverId}] ${text}`,
          username: `${serverId} ${ev}`,
        });
        log.info({ serverId, ev, contentLen: text.length }, 'rce event: webhook posted OK');
      } catch (e) {
        log.error({ err: e, ev }, 'rce-event webhook send failed');
      }
    });
  }
  log.info({ events: FORWARDED_EVENTS.length }, 'rce event bridge wired');
}
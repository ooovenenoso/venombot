/**
 * Server control actions sent over RCON.
 *
 * Rust CE exposes a number of commands over its in-game console:
 *   - `quit`        — terminate the server process
 *   - `restart N`   — schedule a restart in N seconds
 *   - `shutdown N`  — schedule a shutdown in N seconds
 *   - `save`        — force an immediate world save
 *   - `serverinfo`  — return current server information
 *   - `players`     — list connected players
 *   - `kick <name>` — kick a player
 *   - `ban <name>`  — ban a player
 *
 * These get sent via the existing rce.sendCommand() bridge. The Discord-side
 * UX wraps them in /server subcommands and inline buttons on /server list.
 *
 * IMPORTANT: starting (booting) a RustCE.exe process is OUT OF SCOPE because
 * that requires SSH/agent control of the host where the game server runs.
 * The bot only knows the RCON host:port:password. A future enhancement could
 * wire an optional ssh_command field on the server row for that.
 */

import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
} from 'discord.js';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { rce } from '../rce/bridge.js';
import { getServer } from '../db/repositories/servers.js';
import { infoEmbed, successEmbed, warningEmbed } from './embed-helpers.js';
import { postAudit } from './audit.js';
import { getLogger } from '../logger.js';

const log = getLogger().child({ module: 'server-control' });

/** Map of action id → RCON command (with seconds param for restart/shutdown). */
export const CONTROL_COMMANDS: Record<string, (seconds?: number) => string> = {
  restart: (s = 5) => `restart ${s}`,
  shutdown: (s = 5) => `shutdown ${s}`,
  save: () => 'save',
  quit: () => 'quit',
  serverinfo: () => 'serverinfo',
  players: () => 'players',
  kick: () => '', // requires target — use kickPlayer() instead
  ban: () => '', // requires target — use banPlayer() instead
};

/** Plain (interaction-agnostic) RCE action — returns ok + message instead of editing a reply. */
export async function runServerAction(
  opts: {
    guildId: string;
    serverId: string;
    action: 'restart' | 'shutdown' | 'save' | 'quit' | 'serverinfo' | 'players';
    args?: { seconds?: number };
  },
  log = getLogger().child({ module: 'server-control' }),
): Promise<{ ok: boolean; message: string }> {
  const { guildId, serverId, action, args } = opts;
  const seconds = args?.seconds;

  const server = getServer(guildId, serverId);
  if (!server) {
    return { ok: false, message: `Server "${serverId}" not found in this guild.` };
  }

  const cmd = CONTROL_COMMANDS[action](seconds);
  log.info({ action, cmd, serverId, guildId }, 'runServerAction');

  let response: string | undefined;
  let err: string | null = null;
  try {
    response = await rce.sendCommand(guildId, serverId, cmd);
  } catch (e: any) {
    err = e?.message ?? String(e);
    log.warn({ err: e, cmd }, 'control command threw');
  }

  const replyBody =
    response != null && response !== ''
      ? String(response).slice(0, 1500)
      : err
        ? `> ⚠️ ${err.slice(0, 1500)}`
        : '> ✅ Command acknowledged by RCE (no body returned).';

  return {
    ok: err == null,
    message: replyBody,
  };
}

/**
 * Adapter: button interaction → runServerAction + editReply + audit.
 * Preserves the original button-UX (title prefix + success/warning embed).
 */
export async function executeControlAction(opts: {
  deferredInteraction:
    | ChatInputCommandInteraction
    | ButtonInteraction;
  guildId: string;
  serverId: string;
  action: 'restart' | 'shutdown' | 'save' | 'quit' | 'serverinfo' | 'players';
  seconds?: number;
  actorId: string;
  actorTag: string;
}): Promise<void> {
  const { deferredInteraction: i, guildId, serverId, action, seconds, actorId, actorTag } = opts;

  const result = await runServerAction({ guildId, serverId, action, args: { seconds } }, log);

  // Audit only the meaningful state-changing actions
  if (action === 'restart' || action === 'shutdown' || action === 'quit') {
    await postAudit({
      guildId,
      actorId,
      actorTag,
      action: `server.${action}`,
      target: serverId,
      details: CONTROL_COMMANDS[action](seconds),
    }).catch(() => {});
  }

  const titleByAction: Record<string, string> = {
    restart: `🔁 Restart scheduled for \`${serverId}\``,
    shutdown: `⏹ Shutdown scheduled for \`${serverId}\``,
    save: `💾 Save triggered on \`${serverId}\``,
    quit: `🛑 Quit sent to \`${serverId}\``,
    serverinfo: `📊 Serverinfo for \`${serverId}\``,
    players: `👥 Players on \`${serverId}\``,
  };

  await i.editReply({
    embeds: [
      !result.ok
        ? warningEmbed(`${titleByAction[action]}\n\n${result.message}`, 'VenomBot Control')
        : successEmbed(`${titleByAction[action]}\n\n${result.message}`, 'VenomBot Control'),
    ],
  });
}

/**
 * Build the inline button row shown on /server list — one row per server
 * with the four primary control actions. customId encodes guild+server+action.
 */
export function buildControlButtons(
  guildId: string,
  serverId: string,
): ActionRowBuilder<ButtonBuilder> {
  const make = (id: string, label: string, style: ButtonStyle, emoji: string) =>
    new ButtonBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setEmoji(emoji);

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    make(`srv:info:${guildId}:${serverId}`, 'Info', ButtonStyle.Secondary, '📊'),
    make(`srv:players:${guildId}:${serverId}`, 'Players', ButtonStyle.Secondary, '👥'),
    make(`srv:save:${guildId}:${serverId}`, 'Save', ButtonStyle.Primary, '💾'),
    make(`srv:restart:${guildId}:${serverId}`, 'Restart', ButtonStyle.Danger, '🔁'),
  );
}

/**
 * Second row with the destructive actions. Split out so we can stack on
 * narrow screens without overflowing the 5-button-per-row limit.
 * All buttons here require at least operator role.
 */
export function buildControlButtonsDestructive(
  guildId: string,
  serverId: string,
): ActionRowBuilder<ButtonBuilder> {
  const make = (id: string, label: string, style: ButtonStyle, emoji: string) =>
    new ButtonBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setEmoji(emoji);

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    make(`srv:shutdown:${guildId}:${serverId}`, 'Shutdown', ButtonStyle.Danger, '⏹'),
    make(`srv:quit:${guildId}:${serverId}`, 'Quit', ButtonStyle.Danger, '🛑'),
  );
}

/**
 * Handler for inline button presses on /server list messages.
 *
 * customId format: `srv:<action>:<guildId>:<serverId>`
 *   where <action> in {info, players, save, restart, shutdown, quit}
 *
 * Operators+ can press Info/Players/Save/Restart/Shutdown.
 * Only Owner can press Quit (most destructive).
 *
 * Buttons time out after 5 minutes from the message — that's fine, it's
 * an ephemeral control panel only visible to the user who ran /server list.
 */

import type { ButtonInteraction } from 'discord.js';
import { getServer } from '../db/repositories/servers.js';
import { requireAuthz } from './authz.js';
import { errorEmbed } from './embed-helpers.js';
import { executeControlAction } from './server-control.js';
import {
  requestConfirmation,
  type ConfirmableAction,
} from './confirm-flow.js';
import { getLogger } from '../logger.js';

const log = getLogger().child({ module: 'server-control-buttons' });

type ControlAction =
  | 'info'
  | 'players'
  | 'save'
  | 'restart'
  | 'shutdown'
  | 'quit';

const ACTION_AUTHZ: Record<ControlAction, 'operator' | 'owner'> = {
  info: 'operator',
  players: 'operator',
  save: 'operator',
  restart: 'operator',
  shutdown: 'operator',
  quit: 'owner',
};

/** Actions that must go through the type-to-confirm flow. Save/info/players
 *  are reversible/read-only and can execute immediately. */
const CONFIRM_REQUIRED: Record<ControlAction, boolean> = {
  info: false,
  players: false,
  save: false,
  restart: true,
  shutdown: true,
  quit: true,
};

export async function handleServerControlButton(
  interaction: ButtonInteraction,
): Promise<void> {
  const ci = interaction as any;
  const parts = (ci.customId as string).split(':');
  // `srv:<action>:<guildId>:<serverId>`
  if (parts.length !== 4 || parts[0] !== 'srv') {
    return;
  }
  const action = parts[1] as ControlAction;
  const guildId = parts[2];
  const serverId = parts[3];

  // Defensive: only known actions proceed. If a button customId is forged
  // or future actions are added without authz mapping, we silently ignore.
  if (!(action in ACTION_AUTHZ)) {
    return;
  }

  const target = getServer(guildId, serverId);
  if (!target) {
    await ci.reply({
      embeds: [errorEmbed(`Server "${serverId}" no longer exists.`)],
      ephemeral: true,
    });
    return;
  }

  const ok = await requireAuthz(ci, ACTION_AUTHZ[action]);
  if (!ok) return;

  log.info(
    {
      action,
      guildId,
      serverId,
      user: ci.user?.id,
    },
    'control button pressed',
  );

  if (CONFIRM_REQUIRED[action]) {
    // Show a modal that asks the user to type the action name. The execute
    // callback is invoked only after the typed token matches.
    await requestConfirmation({
      interaction: ci,
      action: action as ConfirmableAction,
      guildId,
      serverId,
      execute: async (modalSubmit) => {
        await executeControlAction({
          deferredInteraction: modalSubmit as any,
          guildId,
          serverId,
          action: action as any,
          actorId: ci.user.id,
          actorTag: ci.user.tag,
        });
      },
    });
    return;
  }

  // Non-destructive: defer and execute immediately.
  await ci.deferReply({ ephemeral: true });
  await executeControlAction({
    deferredInteraction: ci,
    guildId,
    serverId,
    action: action === 'info' ? 'serverinfo' : action,
    actorId: ci.user.id,
    actorTag: ci.user.tag,
  });
}

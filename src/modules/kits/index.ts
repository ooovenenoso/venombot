/**
 * Public API of the kits module.
 *
 * Two register entry points
 * =========================
 * 1. The boot-time admin command surface (`register`):
 *    - /kit create|edit|remove|list  (admin)
 *    - modal/select handlers
 *    - autocomplete
 *
 * 2. Per-(guild, server) handler that consumes RCE QuickChat
 *    events. We bind one handler for the home guild + every
 *    registered server in it. The standalone
 *    `wireKitsTriggerForServer` is exposed for tests.
 *
 * Why a per-(guild, server) subscribe path
 * ========================================
 * The rce.js bridge surfaces `manager.on('QuickChat', handler)` but
 * the payload it forwards only contains the player's identity, not
 * the serverIdentifier we parse to dispatch kit rules. So each
 * server the bot is connected to needs its own pre-bound handler
 * that already knows the (guildId, serverId) tuple.
 */
import {
  kitCommandData,
  handleKitCommand,
} from './command.js';
import {
  handleKitCreateSubmit,
  handleKitEditSubmit,
  handleKitRemoveConfirm,
} from './form.js';
import { handleKitAutocomplete } from './autocomplete.js';
import {
  evaluateEvent,
  handleQuickChatEvent,
  type QuickChatEvent,
} from './trigger.js';
import { isSpammyKitRedemption } from './spam-guard.js';

import { listServers } from '../../db/repositories/servers.js';
import { getLogger } from '../../logger.js';
import type { ModuleContext } from '../index.js';

type RceSubscriberOn = (
  event: string,
  handler: (e: unknown) => void | Promise<void>,
) => void;

const HOME_GUILD_ID =
  process.env.HOME_GUILD_ID ?? '';

export const register = (ctx: ModuleContext): void => {
  ctx.log.info('kits module registering');

  ctx.addCommand('kit', kitCommandData, (i) => handleKitCommand(i, ctx.log));

  ctx.addModal('kit-create', handleKitCreateSubmit);
  ctx.addModal('kit-edit', handleKitEditSubmit);
  ctx.addComponent('kit-remove-confirm', handleKitRemoveConfirm);

  ctx.addAutocomplete('kit', handleKitAutocomplete);

  // Bind one kit handler per registered server in the home guild.
  const on = (ctx.rce as unknown as { on: RceSubscriberOn }).on.bind(ctx.rce);
  const log = ctx.log.child({ module: 'kits-trigger' });
  const servers = listServers(HOME_GUILD_ID);
  if (servers.length === 0) {
    log.warn(
      { guildId: HOME_GUILD_ID },
      'kits trigger: no servers registered for home guild; module will be a no-op until /server add runs',
    );
    return;
  }
  for (const s of servers) {
    wireKitsTriggerForServer({
      guildId: HOME_GUILD_ID,
      serverId: s.id,
      on,
      log,
    });
  }
  log.info(
    { guildId: HOME_GUILD_ID, serverCount: servers.length },
    'kits triggers wired',
  );
};

/** Standalone helper that installs the trigger for one (guild, server). */
export function wireKitsTriggerForServer(opts: {
  guildId: string;
  serverId: string;
  on: RceSubscriberOn;
  log?: import('pino').Logger;
}): void {
  const log = opts.log ?? getLogger();
  opts.on('quickChat', (event) => {
    const e = event as QuickChatEvent;
    if (isSpammyKitRedemption(e.player.ign, e.receivedAt)) {
      log.warn(
        { player: e.player.ign },
        'kits trigger: spam guard silenced quickchat',
      );
      return;
    }
    handleQuickChatEvent(e, {
      guildId: opts.guildId,
      serverId: opts.serverId,
      log,
    });
  });
}

// Re-exports for tests / outbound callers.
export {
  evaluateEvent,
  handleQuickChatEvent,
};

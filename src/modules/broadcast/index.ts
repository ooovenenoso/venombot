/**
 * Public API of the broadcast module.
 *
 * A broadcast is a recurring in-game `say` message that the bot
 * dispatches on a fixed interval (in minutes). Operators schedule
 * them via `/broadcast create/edit/remove/list` and the scheduler
 * tick (in `scheduler.ts`) sends the actual messages.
 *
 * Conforms to the standard module contract (see `modules/index.ts`):
 *   - `register(ctx)` is invoked by `activateAll()` at boot.
 *   - The command is added via `ctx.addCommand`.
 *   - The modal / select-menu handlers are added via `ctx.addModal`
 *     and `ctx.addComponent`.
 *   - The scheduler loop is started inline; its teardown is
 *     attached to the lifecycle hook elsewhere.
 */
import {
  broadcastCommandData,
  handleBroadcastCommand,
} from './command.js';
import {
  handleBroadcastCreateSubmit,
  handleBroadcastEditSubmit,
  handleBroadcastRemoveConfirm,
} from './form.js';
import { handleBroadcastAutocomplete } from './autocomplete.js';
import {
  startBroadcastScheduler,
} from './scheduler.js';
import type { ModuleContext } from '../index.js';
import { getLogger } from '../../logger.js';

export const register = (ctx: ModuleContext): void => {
  ctx.log.info('broadcast module registering');

  // /broadcast create | edit | remove | list
  ctx.addCommand(
    'broadcast',
    broadcastCommandData,
    (i) => handleBroadcastCommand(i, ctx.log),
  );

  // ModalSubmit handlers (customId prefixes)
  ctx.addModal('broadcast-create', handleBroadcastCreateSubmit);
  ctx.addModal('broadcast-edit', handleBroadcastEditSubmit);

  // SelectMenu (MessageComponent) handler
  ctx.addComponent('broadcast-remove-confirm', handleBroadcastRemoveConfirm);

  // Autocomplete for the `server` and `broadcast` options
  ctx.addAutocomplete('broadcast', handleBroadcastAutocomplete);

  // Scheduler loop. The teardown function it would normally expose
  // is wired into the lifecycle module by the bot's bootstrap
  // (lifecycle.ts) — there is no need for a start hook in the
  // module's public API today.
  startBroadcastScheduler(
    { client: ctx.client },
    ctx.rce,
    getLogger().child({ module: 'broadcast-scheduler' }),
  );
};

// Re-exports for test ergonomics.
export {
  startBroadcastScheduler,
  stopBroadcastScheduler,
  tickOnce,
  isDue,
  __resetSchedulerForTests,
} from './scheduler.js';
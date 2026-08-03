/**
 * Public API of the scheduled-commands module.
 *
 * Conforms to the standard module contract (see `modules/index.ts`):
 *   - `register(ctx)` is invoked by `activateAll()` at boot.
 *   - The command is added via `ctx.addCommand`.
 *   - Modal / select-menu handlers via `ctx.addModal` and
 *     `ctx.addComponent`.
 *   - Autocomplete via `ctx.addAutocomplete`.
 *   - The scheduler loop is started inline.
 */
import {
  timerCommandData,
  handleTimerCommand,
} from './command.js';
import {
  handleTimerCreateSubmit,
  handleTimerEditSubmit,
  handleTimerRemoveConfirm,
} from './form.js';
import { handleTimerAutocomplete } from './autocomplete.js';
import { startScheduler } from './scheduler.js';
import type { ModuleContext } from '../index.js';
import { getLogger } from '../../logger.js';

export const register = (ctx: ModuleContext): void => {
  ctx.log.info('scheduled-commands module registering');

  // /timer create | edit | remove | list
  ctx.addCommand(
    'timer',
    timerCommandData,
    (i) => handleTimerCommand(i, ctx.log),
  );

  // Modal handlers
  ctx.addModal('timer-create', handleTimerCreateSubmit);
  ctx.addModal('timer-edit', handleTimerEditSubmit);

  // Select-menu handler
  ctx.addComponent('timer-remove-confirm', handleTimerRemoveConfirm);

  // Autocomplete
  ctx.addAutocomplete('timer', handleTimerAutocomplete);

  // Scheduler loop
  startScheduler(
    { client: ctx.client },
    ctx.rce,
    getLogger().child({ module: 'scheduled-commands-scheduler' }),
  );
};

export {
  startScheduler,
  stopScheduler,
  tickOnce,
  isDue,
  __resetSchedulerForTests,
} from './scheduler.js';

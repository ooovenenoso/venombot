import type { ModuleRegister } from '../index.js';
import {
  linkCommand,
  handleLink,
  handleLinkAutocomplete,
} from './command.js';
import { handleLinkSubmit } from './form.js';
import { handleLinkConfirmUnlink, handleLinkCancelUnlink } from './buttons.js';
import {
  registerModalHandler,
  registerComponentHandler,
} from '../interaction-handler-registry.js';

export const register: ModuleRegister = (ctx) => {
  ctx.log.info('activating account-link module');

  ctx.addCommand('link', linkCommand.toJSON(), handleLink);
  ctx.addAutocomplete('link', handleLinkAutocomplete);
  registerModalHandler('link-ign-create', handleLinkSubmit);
  registerModalHandler('link-ign-edit', handleLinkSubmit);
  registerComponentHandler('link-unlink-confirm', handleLinkConfirmUnlink);
  registerComponentHandler('link-unlink-cancel', handleLinkCancelUnlink);
};

/**
 * killfeed module entry point.
 *
 * Registers:
 *   - /killfeed (4 public subcommands) — added in command.ts
 *   - /killfeed-admin (4 admin subcommands) — added in admin-command.ts
 *   - RCE playerKill listener — the actual feature
 *
 * The public / admin command registration is wired by the loader in
 * `src/index.ts` AFTER this `register()` runs (the loader imports
 * command.ts and admin-command.ts directly when needed, but we also
 * re-export the builders + handlers from here for clarity).
 */
import type { ModuleRegister } from '../index.js';
import {
  killfeedCommand,
  handleKillfeed,
  handleKillfeedAutocomplete,
} from './command.js';
import {
  killfeedAdminCommand,
  handleKillfeedAdmin,
  handleKillfeedAdminAutocomplete,
} from './admin-command.js';
import { wireKillfeedListener } from './listener.js';

export const register: ModuleRegister = (ctx) => {
  ctx.log.info('activating killfeed module');

  // Public stats command — no authz, anyone can use it.
  ctx.addCommand('killfeed', killfeedCommand.toJSON(), handleKillfeed);
  ctx.addAutocomplete('killfeed', handleKillfeedAutocomplete);

  // Admin command — handlers do their own isAdmin() check.
  ctx.addCommand('killfeed-admin', killfeedAdminCommand.toJSON(), handleKillfeedAdmin);
  ctx.addAutocomplete('killfeed-admin', handleKillfeedAdminAutocomplete);

  // The actual feature: react to every PlayerKill event the bridge emits.
  wireKillfeedListener(ctx, ctx.log);
};

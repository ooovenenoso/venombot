/**
 * Module loader.
 *
 * A module is a self-contained Discord-side feature that:
 *   - Registers one or more slash commands
 *   - Registers modal handlers (customId prefix)
 *   - Owns its DB tables (migrations + repository)
 *   - May subscribe to events (message create in sender/receiver channels, etc)
 *
 * Modules are loaded eagerly at boot via the `register()` function each
 * module exports. The bot imports `./register.ts` once, which in turn
 * imports every module folder.
 *
 * The contract:
 *   module.register(ctx) where ctx provides:
 *     - ctx.addCommand(name, json, handler) — appends a slash command
 *     - ctx.addModal(prefix, handler)       — handles modal submit
 *     - ctx.client                          — discord.js Client, for
 *                                              adding event listeners
 *     - ctx.log                             — pino child logger scoped
 *                                              to the module name
 *
 * To add a new module: drop a folder under src/modules/<name>/, expose
 * `register(ctx)` in its index, then add one import line to register.ts.
 */
import type {
  ChatInputCommandInteraction,
  AutocompleteInteraction,
  ModalSubmitInteraction,
  ButtonInteraction,
  AnySelectMenuInteraction,
  Client,
} from 'discord.js';
import type { Logger } from 'pino';
import { addCommand as _addCommand } from '../discord/slash-registry.js';
import { modalRegistry as _modalRegistry } from '../discord/modal-registry.js';
import { addAutocomplete as _addAutocomplete } from './autocomplete-registry.js';
import {
  registerComponentHandler as _registerComponentHandler,
  type ComponentHandler,
} from './interaction-handler-registry.js';
import type { RceEventHandler, RceEventName } from '../rce/bridge.js';

export type ModalHandler = (
  interaction: ModalSubmitInteraction,
) => Promise<void> | void;

export type ComponentHandlerT = ComponentHandler;

/**
 * The RCE bridge surface modules can use. Mirrors the relevant methods
 * of `RCEBridge` in `src/rce/bridge.ts` — declared structurally here so
 * modules don't have to import the bridge singleton directly.
 */
export type RceSubscriber = {
  on(event: RceEventName, handler: RceEventHandler): void;
};

export type ModuleContext = {
  addCommand: (
    name: string,
    json: unknown,
    handler: (i: ChatInputCommandInteraction) => Promise<void> | void,
  ) => void;
  addModal: (prefix: string, handler: ModalHandler) => void;
  /**
   * Register a handler for a MessageComponent interaction (button
   * press or select-menu submit) keyed by the first ":"-segment of
   * customId. Used by the broadcast module for the remove-confirm
   * select menu.
   */
  addComponent: (prefix: string, handler: ComponentHandler) => void;
  addAutocomplete: (
    name: string,
    handler: (i: AutocompleteInteraction) => Promise<void> | void,
  ) => void;
  client: Client;
  log: Logger;
  /**
   * The RCE bridge. Modules that need to react to game-server events
   * (kills, joins, etc) can subscribe here. The same bridge is used by
   * the core `wireRceEventBridge` — multiple `on()` handlers for the
   * same event are allowed, so modules and core coexist.
   */
  rce: RceSubscriber;
};

export type ModuleRegister = (ctx: ModuleContext) => void | Promise<void>;

const modules: { name: string; register: ModuleRegister }[] = [];

export function registerModule(
  name: string,
  register: ModuleRegister,
): void {
  modules.push({ name, register });
}

export function getModules(): readonly {
  name: string;
  register: ModuleRegister;
}[] {
  return modules;
}

export async function activateAll(
  ctx: Omit<ModuleContext, 'addCommand' | 'addModal' | 'addAutocomplete' | 'addComponent'>,
): Promise<void> {
  const full: ModuleContext = {
    ...ctx,
    addCommand: _addCommand,
    addModal: ((prefix: string, handler: ModalHandler) =>
      _modalRegistry.addModal(prefix, handler)) as ModuleContext['addModal'],
    addComponent: _registerComponentHandler,
    addAutocomplete: _addAutocomplete,
  };
  for (const m of modules) {
    await m.register(full);
  }
}

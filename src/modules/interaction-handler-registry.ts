/**
 * Pluggable interaction handler registry for modules.
 *
 * Modules register handlers for ModalSubmit / MessageComponent
 * interactions keyed by the first ":"-segment of `customId`. The core
 * interaction router in `src/handlers/interaction-create.ts` consults
 * this registry before falling back to its hardcoded prefixes.
 *
 * Why: the core router only knew about a handful of hardcoded prefixes
 * (`srv:`, `admin-roles-pick:`, modal prefixes registered globally).
 * New modules shouldn't have to edit core files.
 */

import type {
  ModalSubmitInteraction,
  ButtonInteraction,
  AnySelectMenuInteraction,
} from 'discord.js';

export type ModalHandler = (
  interaction: ModalSubmitInteraction,
) => Promise<void> | void;

/**
 * Component handler accepts the union of Button and SelectMenu interactions
 * (the two MessageComponentInteraction subtypes). Handlers should narrow
 * with `interaction.isButton()` / `interaction.isStringSelectMenu()` as
 * needed.
 */
export type ComponentHandler = (
  interaction: ButtonInteraction | AnySelectMenuInteraction,
) => Promise<void> | void;

export type InteractionKind = 'modal' | 'component';

const modalHandlers = new Map<string, ModalHandler>();
const componentHandlers = new Map<string, ComponentHandler>();

/**
 * Register a handler for ModalSubmit interactions whose customId starts
 * with `prefix`. The prefix is the first ":"-segment (e.g. `link-ign-create`).
 */
export function registerModalHandler(prefix: string, handler: ModalHandler): void {
  if (modalHandlers.has(prefix)) {
    throw new Error(`duplicate modal handler: ${prefix}`);
  }
  modalHandlers.set(prefix, handler);
}

/**
 * Register a handler for MessageComponent (button/select) interactions
 * whose customId starts with `prefix`.
 */
export function registerComponentHandler(
  prefix: string,
  handler: ComponentHandler,
): void {
  if (componentHandlers.has(prefix)) {
    throw new Error(`duplicate component handler: ${prefix}`);
  }
  componentHandlers.set(prefix, handler);
}

/** Look up a modal handler by customId prefix. The prefix is the FULL first segment
 *  (everything up to the first `:`), so handlers like `agent_support:request`
 *  (which contain a colon in their own prefix) still match `agent_support:request:<id>`. */
export function findModalHandler(customId: string): ModalHandler | undefined {
  const prefixes = [...modalHandlers.keys()].sort((a, b) => b.length - a.length);
  const prefix = prefixes.find((p) => customId === p || customId.startsWith(`${p}:`));
  return prefix ? modalHandlers.get(prefix) : undefined;
}

/** Look up a component handler by customId prefix. Same matching rules as findModalHandler. */
export function findComponentHandler(customId: string): ComponentHandler | undefined {
  const prefixes = [...componentHandlers.keys()].sort((a, b) => b.length - a.length);
  const prefix = prefixes.find((p) => customId === p || customId.startsWith(`${p}:`));
  return prefix ? componentHandlers.get(prefix) : undefined;
}

/** Test-only: clear all module-registered handlers. */
export function _resetForTests(): void {
  modalHandlers.clear();
  componentHandlers.clear();
}

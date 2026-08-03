/**
 * Registry of slash-command autocomplete handlers for module commands.
 *
 * The core interaction router imports this file once at boot. Modules
 * call registerAutocompleteHandler() to subscribe their handlers. The
 * router then dispatches by commandName.
 *
 * Pattern: only the router knows the live interaction event; modules
 * just register a (name, handler) pair. The router runs the handler
 * inside its existing try/catch so module bugs cannot crash the loop.
 */

export type AutocompleteHandler = (interaction: any) => Promise<void> | void;
export type AutocompleteSubscriber = (
  name: string,
  handler: AutocompleteHandler,
) => void;

let subscriber: AutocompleteSubscriber | null = null;

export function registerAutocompleteHandler(s: AutocompleteSubscriber): void {
  subscriber = s;
}

/**
 * Module-side helper. No-op if the router has not subscribed yet
 * (which is fine because modules are activated after the router wires
 * itself, so the subscription is always present in practice).
 */
export function addAutocomplete(name: string, handler: AutocompleteHandler): void {
  if (!subscriber) {
    throw new Error(
      'autocomplete registry not initialised — router must import this file before modules activate',
    );
  }
  subscriber(name, handler);
}

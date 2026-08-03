import type { ModalSubmitInteraction } from 'discord.js';

export type ModalHandler = (
  interaction: ModalSubmitInteraction,
) => Promise<void> | void;

export class ModalRegistry {
  private handlers = new Map<string, ModalHandler>();

  register(prefix: string, handler: ModalHandler): void {
    this.handlers.set(prefix, handler);
  }

  /** Add an additional handler at runtime (used by modules). */
  addModal(prefix: string, handler: ModalHandler): void {
    this.register(prefix, handler);
  }

  /**
   * Dispatch a modal submit to the handler whose registered prefix matches the
   * start of the interaction customId. We use `startsWith` rather than a
   * split-on-':' lookup so that customId formats like `<prefix>:<id>` or
   * `<prefix>:<a>:<b>` resolve correctly, regardless of how many colons the
   * payload section contains. The registered prefix must be the FULL id
   * (e.g. `agent_support:request`, not just `agent_support`).
   */
  async dispatch(interaction: ModalSubmitInteraction): Promise<void> {
    const customId = interaction.customId;
    // Sort registered prefixes by length (longest first) so the most specific
    // prefix wins when one is a prefix of another.
    const prefixes = [...this.handlers.keys()].sort((a, b) => b.length - a.length);
    const prefix = prefixes.find((p) => customId === p || customId.startsWith(`${p}:`));
    const handler = prefix ? this.handlers.get(prefix) : undefined;
    if (!handler) throw new Error(`no handler for modal prefix "${customId}"`);
    await handler(interaction);
  }
}

export const modalRegistry = new ModalRegistry();

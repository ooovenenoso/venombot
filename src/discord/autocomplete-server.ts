import type { AutocompleteInteraction } from 'discord.js';
import { listServers } from '../db/repositories/servers.js';
import { getLogger } from '../logger.js';

const log = getLogger().child({ module: 'autocomplete-server' });

export async function handleServerAutocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  const focused = interaction.options.getFocused();
  const guildId = interaction.guildId!;
  const cmd = interaction.commandName;
  const sub = (interaction.options as any).getSubcommand?.(false) ?? null;
  const all = listServers(guildId);
  const v = String(focused ?? '').toLowerCase();
  const matches = all
    .filter(
      (s) => s.id.includes(v) || s.label.toLowerCase().includes(v),
    )
    .slice(0, 25)
    .map((s) => ({
      // Identifier FIRST so the suggestion preview shows what the user
      // is typing-for (the id) and not just the human label.
      name: `${s.id} (${s.label})`,
      value: s.id,
    }));
  log.info(
    { cmd, sub, guildId, focused: v, totalServers: all.length, returning: matches.length },
    'autocomplete requested',
  );
  await interaction.respond(matches);
}
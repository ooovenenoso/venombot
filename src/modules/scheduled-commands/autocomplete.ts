/**
 * Autocomplete handler for the /timer command.
 *
 * Mirrors the broadcast autocomplete: the `server` option
 * enumerates registered servers, the `timer` option enumerates
 * existing scheduled commands for the guild.
 */
import type { AutocompleteInteraction } from 'discord.js';
import { listServers } from '../../db/repositories/servers.js';
import { listScheduledCommands } from '../../db/repositories/scheduled-commands.js';

const MAX_CHOICES = 25;

export async function handleTimerAutocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.respond([]);
    return;
  }
  const sub = interaction.options.getSubcommand(false);
  const focused = interaction.options.getFocused(true).name;
  const query = (interaction.options.getFocused(true).value ?? '')
    .toLowerCase()
    .trim();

  if (sub === 'create') {
    if (focused !== 'server') {
      await interaction.respond([]);
      return;
    }
    const servers = listServers(guildId);
    const choices = servers
      .filter(
        (s) =>
          !query ||
          s.id.toLowerCase().includes(query) ||
          s.label.toLowerCase().includes(query),
      )
      .slice(0, MAX_CHOICES)
      .map((s) => ({
        name: `${s.label} (${s.id})`.slice(0, 100),
        value: s.id,
      }));
    await interaction.respond(choices);
    return;
  }

  if (sub === 'edit' || sub === 'remove') {
    if (focused !== 'timer') {
      await interaction.respond([]);
      return;
    }
    const rows = listScheduledCommands(guildId);
    const choices = rows
      .filter((r) => {
        if (!query) return true;
        const hay =
          `${r.id} ${r.serverId} ${r.commandText}`.toLowerCase();
        return hay.includes(query);
      })
      .slice(0, MAX_CHOICES)
      .map((r) => ({
        name:
          `#${r.id} · ${r.serverId} · every ${r.intervalMin}m · ${r.commandText.slice(0, 50)}`.slice(
            0,
            100,
          ),
        value: String(r.id),
      }));
    await interaction.respond(choices);
    return;
  }

  await interaction.respond([]);
}

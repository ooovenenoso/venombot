/**
 * Autocomplete handler for the `/broadcast` command.
 *
 * Two flavors inside one handler:
 *   - The `server` option on `/broadcast create` should auto-complete
 *     from the registered servers in the guild, like `/control` does.
 *   - The `broadcast` option on `/broadcast edit|remove` should
 *     auto-complete from the existing broadcasts in the guild,
 *     formatted as "<id> · <serverId> · every <intervalMin>m · <msg>".
 *
 * We distinguish by looking at `interaction.options.getSubcommand()`
 * and `getFocused(true).name`.
 */
import type { AutocompleteInteraction } from 'discord.js';
import { listServers } from '../../db/repositories/servers.js';
import { listBroadcasts } from '../../db/repositories/broadcasts.js';

const MAX_CHOICES = 25; // Discord's autocomplete cap.

export async function handleBroadcastAutocomplete(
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
      .filter((s) => !query || s.id.toLowerCase().includes(query) || s.label.toLowerCase().includes(query))
      .slice(0, MAX_CHOICES)
      .map((s) => ({
        name: `${s.label} (${s.id})`.slice(0, 100),
        value: s.id,
      }));
    await interaction.respond(choices);
    return;
  }

  if (sub === 'edit' || sub === 'remove') {
    if (focused !== 'broadcast') {
      await interaction.respond([]);
      return;
    }
    const rows = listBroadcasts(guildId);
    const choices = rows
      .filter((r) => {
        if (!query) return true;
        const hay =
          `${r.id} ${r.serverId} ${r.message}`.toLowerCase();
        return hay.includes(query);
      })
      .slice(0, MAX_CHOICES)
      .map((r) => ({
        name: `#${r.id} · ${r.serverId} · every ${r.intervalMin}m · ${r.message.slice(0, 50)}`.slice(0, 100),
        value: String(r.id),
      }));
    await interaction.respond(choices);
    return;
  }

  await interaction.respond([]);
}
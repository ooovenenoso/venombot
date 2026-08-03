/**
 * Autocomplete handler for /kit.
 *
 * - `server`           (in /kit create, /kit list) — autocomplete
 *                       lists every registered server in the guild.
 * - `trigger_quickchat` (in /kit create)          — autocomplete over
 *                       the static catalog of Rust quickchat enums.
 *                       Label format: "NEED_Food  ·  friendly text"
 * - `rule`             (in /kit edit, /kit remove) — autocomplete
 *                       lists every kit rule in the guild.
 */
import type { AutocompleteInteraction } from 'discord.js';
import { listServers } from '~/db/repositories/servers.js';
import { listKitRulesForGuild } from '~/db/repositories/kits.js';
import { QUICK_CHAT_CATALOG } from './quickchat-catalog.js';
import { SAY_PRESETS } from './say-presets.js';

const MAX = 25;

/**
 * Display order for the no-query "first member of each category"
 * dropdown. We use the catalog's own category metadata to find
 * first-matches, but the *order* is operator-facing: combat
 * should not bury the most common case (food) at the bottom.
 */
const categoryOrder = [
  'Need',
  'Have',
  'Response',
  'Combat',
  'Building',
  'Activity',
  'Question',
  'Order',
  'Location',
];

export type InUseContext = {
  guildId: string;
  serverId: string;
  /** Enum names already bound to a rule on that (guild, server). */
  usedEnumNames: Set<string>;
};

export function getQuickChatAutocompleteChoices(
  rawQuery: string,
  category?: string | null,
  inUse?: InUseContext,
): Array<{ name: string; value: string }> {
  const query = rawQuery.toLowerCase().trim();
  const categoryEntries = category
    ? QUICK_CHAT_CATALOG.filter((entry) => entry.category === category)
    : QUICK_CHAT_CATALOG;
  const exactSelected = categoryEntries.some(
    (entry) => entry.enumName.toLowerCase() === query,
  );
  const pool =
    !query || exactSelected
      ? categoryEntries
      : categoryEntries.filter((entry) =>
          `${entry.enumName} ${entry.friendly}`.toLowerCase().includes(query),
        );

  const used = inUse?.usedEnumNames;
  return pool.slice(0, MAX).map((entry) => {
    const base = `${entry.enumName}  ·  ${entry.friendly}`.slice(0, 90);
    const marker = used?.has(entry.enumName) ? '  ·in use' : '';
    return { name: (base + marker).slice(0, 100), value: entry.enumName };
  });
}

export async function handleKitAutocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.respond([]);
    return;
  }
  const focused = interaction.options.getFocused(true).name;
  const query = (interaction.options.getFocused(true).value ?? '')
    .toLowerCase()
    .trim();

  if (focused === 'server') {
    const rows = listServers(guildId);
    const choices = rows
      .filter(
        (s) =>
          !query ||
          s.id.toLowerCase().includes(query) ||
          s.label.toLowerCase().includes(query),
      )
      .slice(0, MAX)
      .map((s) => ({
        name: `${s.label} (${s.id})`.slice(0, 100),
        value: s.id,
      }));
    await interaction.respond(choices);
    return;
  }

  if (focused === 'trigger_quickchat') {
    const category = interaction.options.getString('quickchat_category');
    const serverIdRaw = interaction.options.getString('server');
    const usedEnumNames = new Set<string>();
    if (serverIdRaw) {
      const rules = listKitRulesForGuild(guildId).filter(
        (r) => r.serverId.toLowerCase() === serverIdRaw.toLowerCase(),
      );
      for (const r of rules) usedEnumNames.add(r.triggerQuickchat);
    }
    await interaction.respond(
      getQuickChatAutocompleteChoices(query, category, {
        guildId,
        serverId: serverIdRaw ?? '',
        usedEnumNames,
      }),
    );
    return;
  }

  if (focused === 'say_preset') {
    const choices = SAY_PRESETS.filter((p) => {
      if (!query) return true;
      const hay =
        `${p.id} ${p.label} ${p.description}`.toLowerCase();
      return hay.includes(query);
    })
      .slice(0, MAX)
      .map((p) => ({
        // Autocomplete rows have a 100-char cap. Label is the
        // visual, description shows under it as muted text.
        name: p.label.slice(0, 100),
        value: p.id,
      }));
    return await interaction.respond(choices);
  }

  if (focused === 'rule') {
    const rows = listKitRulesForGuild(guildId);
    const choices = rows
      .filter((r) => {
        if (!query) return true;
        const hay = `${r.id} ${r.serverId} ${r.kitName} ${r.triggerQuickchat}`.toLowerCase();
        return hay.includes(query);
      })
      .slice(0, MAX)
      .map((r) => ({
        name:
          `#${r.id} · ${r.serverId} · ${r.kitName} · ${r.triggerQuickchat}`.slice(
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
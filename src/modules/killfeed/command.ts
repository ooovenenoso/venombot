/**
 * /killfeed — public stats command. Anyone in the guild can use it.
 *
 * Subcommands:
 *   - stats    player:(ign:str|user:User)  [server:str] [window:24h|7d|30d|all]
 *   - top      [server:str] [window:...] [by:kills|deaths|kd] [limit:5|10|25]
 *   - recent   [server:str] [player:str] [limit:5|10|25]
 *   - matchup  player_a:str  player_b:str  [server:str] [window:...]
 */
import {
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type AutocompleteInteraction,
  MessageFlags,
} from 'discord.js';
import { errorEmbed, infoEmbed, successEmbed } from '../../discord/embed-helpers.js';
import { handleServerAutocomplete } from '../../discord/autocomplete-server.js';
import { listServers } from '../../db/repositories/servers.js';
import {
  getStats,
  getTop,
  getRecent,
  getMatchup,
  type LeaderboardSort,
} from './repository.js';

type WindowKey = '24h' | '7d' | '30d' | 'all';
const WINDOWS: Record<WindowKey, number | null> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
  all: null,
};
function parseWindow(raw: string | null): WindowKey {
  if (raw === '24h' || raw === '7d' || raw === '30d' || raw === 'all') return raw;
  return '7d';
}
function sinceMsFromWindow(key: WindowKey): number | undefined {
  const ms = WINDOWS[key];
  return ms === null ? undefined : Date.now() - ms;
}

// ────────── SlashCommandBuilder ──────────

export const killfeedCommand = new SlashCommandBuilder()
  .setName('killfeed')
  .setDescription('Public killfeed stats and history')
  .addSubcommand((s) =>
    s
      .setName('stats')
      .setDescription('Show kills, deaths, K/D and top enemies for a player')
      .addStringOption((o) =>
        o
          .setName('player')
          .setDescription('In-game name to look up')
          .setRequired(true),
      )
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Server identifier (omit to aggregate across all)')
          .setRequired(false)
          .setAutocomplete(true),
      )
      .addStringOption((o) =>
        o
          .setName('window')
          .setDescription('Time window')
          .setRequired(false)
          .addChoices(
            { name: 'Last 24 hours', value: '24h' },
            { name: 'Last 7 days', value: '7d' },
            { name: 'Last 30 days', value: '30d' },
            { name: 'All time', value: 'all' },
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('top')
      .setDescription('Leaderboard — top killers, deaths, or K/D')
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Server identifier (omit to aggregate across all)')
          .setRequired(false)
          .setAutocomplete(true),
      )
      .addStringOption((o) =>
        o
          .setName('window')
          .setDescription('Time window')
          .setRequired(false)
          .addChoices(
            { name: 'Last 24 hours', value: '24h' },
            { name: 'Last 7 days', value: '7d' },
            { name: 'Last 30 days', value: '30d' },
            { name: 'All time', value: 'all' },
          ),
      )
      .addStringOption((o) =>
        o
          .setName('by')
          .setDescription('Sort key')
          .setRequired(false)
          .addChoices(
            { name: 'Kills', value: 'kills' },
            { name: 'Deaths', value: 'deaths' },
            { name: 'K/D', value: 'kd' },
          ),
      )
      .addStringOption((o) =>
        o
          .setName('limit')
          .setDescription('How many rows')
          .setRequired(false)
          .addChoices(
            { name: '5', value: '5' },
            { name: '10', value: '10' },
            { name: '25', value: '25' },
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('recent')
      .setDescription('Show the most recent kills')
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Server identifier (omit to show all)')
          .setRequired(false)
          .setAutocomplete(true),
      )
      .addStringOption((o) =>
        o
          .setName('player')
          .setDescription('In-game name filter (matches victim or killer)')
          .setRequired(false),
      )
      .addStringOption((o) =>
        o
          .setName('limit')
          .setDescription('How many rows')
          .setRequired(false)
          .addChoices(
            { name: '5', value: '5' },
            { name: '10', value: '10' },
            { name: '25', value: '25' },
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('matchup')
      .setDescription('Head-to-head between two players')
      .addStringOption((o) =>
        o.setName('player_a').setDescription('First in-game name').setRequired(true),
      )
      .addStringOption((o) =>
        o.setName('player_b').setDescription('Second in-game name').setRequired(true),
      )
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Server identifier (omit to aggregate across all)')
          .setRequired(false)
          .setAutocomplete(true),
      )
      .addStringOption((o) =>
        o
          .setName('window')
          .setDescription('Time window')
          .setRequired(false)
          .addChoices(
            { name: 'Last 24 hours', value: '24h' },
            { name: 'Last 7 days', value: '7d' },
            { name: 'Last 30 days', value: '30d' },
            { name: 'All time', value: 'all' },
          ),
      ),
  );

// ────────── handler ──────────

export async function handleKillfeed(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  if (!interaction.guildId) {
    await interaction.reply({
      embeds: [errorEmbed('This command must be used in a guild.')],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const guildId = interaction.guildId;
  const sub = interaction.options.getSubcommand();

  // Validate server (if provided) once, for all subs.
  const serverId = interaction.options.getString('server') ?? undefined;
  if (serverId) {
    const known = listServers(guildId).some((s) => s.id === serverId);
    if (!known) {
      await interaction.reply({
        embeds: [errorEmbed(`Server "${serverId}" is not registered.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
  }
  const windowKey = parseWindow(interaction.options.getString('window'));
  const sinceMs = sinceMsFromWindow(windowKey);

  if (sub === 'stats') {
    const ign = interaction.options.getString('player', true);
    const s = getStats({ guildId, serverId, ign, sinceMs });
    if (s.kills === 0 && s.deaths === 0) {
      await interaction.reply({
        embeds: [infoEmbed(`No kills involving **${ign}** in the selected window.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const topKillerLine = s.topKillers.length
      ? s.topKillers.map((t) => `\`${t.ign}\` (${t.count})`).join(', ')
      : '—';
    const topVictimLine = s.topVictims.length
      ? s.topVictims.map((t) => `\`${t.ign}\` (${t.count})`).join(', ')
      : '—';
    await interaction.reply({
      embeds: [
        successEmbed(
          [
            `**Player:** \`${s.ign}\``,
            `**Kills:** ${s.kills}`,
            `**Deaths:** ${s.deaths}`,
            `**K/D:** ${s.kd}`,
            `**Window:** ${windowKey}${serverId ? ` · server \`${serverId}\`` : ' · all servers'}`,
            ``,
            `**Top killers of ${s.ign}:** ${topKillerLine}`,
            `**Top victims of ${s.ign}:** ${topVictimLine}`,
          ].join('\n'),
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (sub === 'top') {
    const sort = (interaction.options.getString('by') as LeaderboardSort | null) ?? 'kills';
    const limit = parseInt(interaction.options.getString('limit') ?? '10', 10);
    const rows = getTop({ guildId, serverId, sinceMs, sort, limit });
    if (rows.length === 0) {
      await interaction.reply({
        embeds: [infoEmbed('No data in the selected window.')],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const lines = rows.map(
      (r, i) =>
        `**${i + 1}.** \`${r.ign}\` — ${r.kills} kills · ${r.deaths} deaths · K/D ${r.kd}`,
    );
    await interaction.reply({
      embeds: [
        successEmbed(
          `**Top by ${sort}** (${windowKey}${serverId ? ` · \`${serverId}\`` : ''})\n\n${lines.join('\n')}`,
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (sub === 'recent') {
    const ign = interaction.options.getString('player') ?? undefined;
    const limit = parseInt(interaction.options.getString('limit') ?? '10', 10);
    const rows = getRecent({ guildId, serverId, ign, limit });
    if (rows.length === 0) {
      await interaction.reply({
        embeds: [infoEmbed('No kills in the selected window.')],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const lines = rows.map(formatRecentLine);
    await interaction.reply({
      embeds: [
        successEmbed(
          `**Recent kills**${serverId ? ` on \`${serverId}\`` : ''}${ign ? ` involving \`${ign}\`` : ''}\n\n${lines.join('\n')}`,
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (sub === 'matchup') {
    const a = interaction.options.getString('player_a', true);
    const b = interaction.options.getString('player_b', true);
    if (a === b) {
      await interaction.reply({
        embeds: [errorEmbed('player_a and player_b must differ.')],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const m = getMatchup({ guildId, serverId, ignA: a, ignB: b, sinceMs });
    if (m.encounters === 0) {
      await interaction.reply({
        embeds: [infoEmbed(`No encounters between **${a}** and **${b}** in the selected window.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await interaction.reply({
      embeds: [
        successEmbed(
          [
            `**Matchup:** \`${a}\` vs \`${b}\``,
            `**Window:** ${windowKey}${serverId ? ` · server \`${serverId}\`` : ''}`,
            ``,
            `\`${a}\` killed \`${b}\` **${m.aKilledB}** time(s)`,
            `\`${b}\` killed \`${a}\` **${m.bKilledA}** time(s)`,
            `**Total encounters:** ${m.encounters}`,
          ].join('\n'),
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
}

function formatRecentLine(r: {
  killedAt: number;
  serverId: string;
  victimIgn: string;
  victimType: string;
  killerIgn: string;
  killerType: string;
  killerId: string | null;
}): string {
  const t = new Date(r.killedAt).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  return `\`${t}\` · [\`${r.serverId}\`] \`${r.victimIgn}\` ← \`${r.killerIgn}\` (${r.killerType}${r.killerId ? `:${r.killerId}` : ''})`;
}

export async function handleKillfeedAutocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  await handleServerAutocomplete(interaction as any);
}

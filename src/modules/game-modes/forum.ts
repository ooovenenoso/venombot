import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  ForumChannel,
  ThreadChannel,
} from 'discord.js';
import {
  getArena,
  getGame,
  getGameForum,
  getGameForumPost,
  listEnabledGames,
  setGameForum,
  setGameForumPost,
  UNLIMITED_SCORE,
  type GameRow,
} from '../../db/repositories/game-modes.js';

type RuntimeStatus = {
  state: string;
  players: string[];
  scores: Record<string, number>;
  teams: { red: string[]; blue: string[] };
} | null;

let client: Client | null = null;
let statusProvider: ((guildId: string, serverId: string, gameId: number) => RuntimeStatus) | null = null;
const syncing = new Set<number>();
const dirty = new Set<number>();

export function initializeGameForum(
  discordClient: Client,
  provider: (guildId: string, serverId: string, gameId: number) => RuntimeStatus,
): void {
  client = discordClient;
  statusProvider = provider;
}

export async function configureGameForum(guildId: string, channelId: string): Promise<void> {
  if (!client) throw new Error('Discord client is not ready.');
  const channel = await client.channels.fetch(channelId);
  if (!channel || channel.type !== ChannelType.GuildForum) {
    throw new Error('Select a Discord Forum channel.');
  }
  setGameForum(guildId, channelId);
  await Promise.all(listEnabledGames(guildId).map((game) => syncGameForumPost(game.id)));
}

function joinable(game: GameRow, status: RuntimeStatus): boolean {
  if (!game.enabled) return false;
  if (status?.state === 'running') return game.scoreLimit === UNLIMITED_SCORE;
  return status?.state === 'lobby' || status?.state === 'idle';
}

export function buildGameForumEmbed(game: GameRow, status: RuntimeStatus): EmbedBuilder {
  const state = status?.state ?? (game.enabled ? 'lobby' : 'disabled');
  const arena = game.arenaId ? getArena(game.arenaId) : null;
  const score = game.scoreLimit === UNLIMITED_SCORE ? 'Unlimited' : String(game.scoreLimit);
  const players = status?.players ?? [];
  const scores = Object.entries(status?.scores ?? {});
  const available = joinable(game, status);
  const statusLabel = !game.enabled
    ? 'Disabled'
    : state === 'running'
      ? 'In progress'
      : state === 'stopped'
        ? 'Finished'
        : available
          ? 'Available to join'
          : 'Lobby closed';
  const color = !game.enabled
    ? 0x999999
    : state === 'running'
      ? 0xff6600
      : state === 'stopped'
        ? 0x999999
        : 0x2ecc71;

  const embed = new EmbedBuilder()
    .setTitle(`${game.mode} · ${game.name}`)
    .setColor(color)
    .setDescription(
      available
        ? 'Players with a linked account can press **Join Game** below to enter the lobby.'
        : 'This match is not currently accepting new players.',
    )
    .addFields(
      { name: 'Status', value: statusLabel, inline: true },
      { name: 'Server', value: game.serverId, inline: true },
      { name: 'Mode', value: game.mode, inline: true },
      { name: 'Arena', value: arena?.name ?? 'legacy spawn', inline: true },
      { name: 'Kit', value: game.kitName, inline: true },
      { name: 'Score', value: score, inline: true },
      {
        name: `Players (${players.length})`,
        value: players.length ? players.join(', ') : 'None',
        inline: false,
      },
    );
  if (scores.length) {
    embed.addFields({
      name: 'Current score',
      value: scores.map(([name, value]) => `${name} ${value}`).join(' · '),
      inline: false,
    });
  }
  if (arena?.mapUrl) embed.setImage(arena.mapUrl);
  return embed;
}

export function buildGameForumComponents(game: GameRow, status: RuntimeStatus) {
  const available = joinable(game, status);
  const leaveable =
    game.enabled && (status?.state === 'lobby' || status?.state === 'running') &&
    (status?.players.length ?? 0) > 0;
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`game-join:${game.id}`)
        .setLabel('Join Game')
        .setEmoji('➡️')
        .setStyle(ButtonStyle.Success)
        .setDisabled(!available),
      new ButtonBuilder()
        .setCustomId(`game-leave:${game.id}`)
        .setLabel('Leave Game')
        .setEmoji('⬅️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!leaveable),
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`game-refresh:${game.id}`)
        .setLabel('Refresh')
        .setStyle(ButtonStyle.Secondary),
    ),
  ];
}

async function publish(
  channel: ForumChannel,
  game: GameRow,
  status: RuntimeStatus,
): Promise<void> {
  const embed = buildGameForumEmbed(game, status);
  const components = buildGameForumComponents(game, status);
  const stored = getGameForumPost(game.id);
  if (stored) {
    try {
      const thread = await client!.channels.fetch(stored.threadId) as ThreadChannel | null;
      const message = thread ? await thread.messages.fetch(stored.messageId) : null;
      if (message) {
        await message.edit({ embeds: [embed], components });
        return;
      }
    } catch {
      // Recreate the post below.
    }
  }
  const thread = await channel.threads.create({
    name: `${game.mode} · ${game.name}`.slice(0, 100),
    message: {
      embeds: [embed],
      components,
    },
    reason: `Live game listing for game #${game.id}`,
  });
  const starter = await thread.fetchStarterMessage();
  if (starter) setGameForumPost(game.id, thread.id, starter.id);
}

export async function syncGameForumPost(gameId: number): Promise<void> {
  if (!client) return;
  if (syncing.has(gameId)) {
    dirty.add(gameId);
    return;
  }
  const game = getGame(gameId);
  if (!game) return;
  const channelId = getGameForum(game.guildId);
  if (!channelId) return;
  syncing.add(gameId);
  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel || channel.type !== ChannelType.GuildForum) return;
    const status = statusProvider?.(game.guildId, game.serverId, game.id) ?? null;
    await publish(channel as ForumChannel, game, status);
  } finally {
    syncing.delete(gameId);
    if (dirty.delete(gameId)) queueMicrotask(() => queueGameForumSync(gameId));
  }
}

export function queueGameForumSync(gameId: number): void {
  void syncGameForumPost(gameId).catch(() => undefined);
}

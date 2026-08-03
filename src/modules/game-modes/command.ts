import {
  SlashCommandBuilder,
  ChannelType,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { requireAuthz } from '../../discord/authz.js';
import { escapeQuotes } from '../../discord/escape.js';
import {
  addArenaSpawn,
  createArena,
  createGame,
  getArena,
  getGame,
  listArenaSpawns,
  listArenas,
  listEnabledGames,
  listGames,
  setArenaMapUrl,
  setGameEnabled,
  setGameLobbyOpen,
  updateGame,
  UNLIMITED_SCORE,
} from '../../db/repositories/game-modes.js';
import { listServers } from '../../db/repositories/servers.js';
import { listLinkedAccounts, getLinkedAccount } from '../account-link/repository.js';
import { enqueueCommand } from '../command-queue.js';
import { rce } from '../../rce/bridge.js';
import { canonicalCoordinates, parseCoordinates } from './runtime.js';
import { gameModeManager } from './manager.js';
import { configureGameForum, queueGameForumSync } from './forum.js';

export function parseScoreOption(value: string): number {
  if (value.toLowerCase() === 'unlimited') return UNLIMITED_SCORE;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error('Score must be a positive integer or Unlimited.');
  return parsed;
}
const scoreChoices = (option: any) => option.addChoices(
  { name: 'Unlimited', value: 'unlimited' },
  ...[1, 3, 5, 10, 25, 50, 100].map((value) => ({ name: String(value), value: String(value) })),
);

const withServer = (sub: any) =>
  sub.addStringOption((option: any) =>
    option
      .setName('server')
      .setDescription('Server ID')
      .setRequired(true)
      .setAutocomplete(true),
  );
const withId = (sub: any) =>
  sub.addIntegerOption((option: any) =>
    option.setName('id').setDescription('Game ID').setRequired(true).setAutocomplete(true),
  );

export const gameCommandData = new SlashCommandBuilder()
  .setName('game')
  .setDescription('Concurrent FFA/TDM lobbies with reusable arenas (v2)')
  .addSubcommand((sub) =>
    withServer(
      sub
        .setName('arena-create')
        .setDescription('Create a reusable arena')
        .addStringOption((o) => o.setName('name').setDescription('Arena name').setRequired(true)),
    ),
  )
  .addSubcommand((sub) =>
    withServer(
      sub
        .setName('arena-spawn-add')
        .setDescription('Add a reusable spawn using a player in-game position')
        .addIntegerOption((o) =>
          o.setName('arena').setDescription('Arena').setRequired(true).setAutocomplete(true),
        )
        .addStringOption((o) =>
          o
            .setName('team')
            .setDescription('Spawn group')
            .setRequired(true)
            .addChoices({ name: 'A / FFA', value: 'A' }, { name: 'B / TDM', value: 'B' }),
        )
        .addStringOption((o) =>
          o
            .setName('player')
            .setDescription('In-game player to capture position from (via printpos)')
            .setRequired(true)
            .setAutocomplete(true),
        ),
    ),
  )
  .addSubcommand((sub) => withServer(sub.setName('arena-list').setDescription('List reusable arenas and spawn counts')))
  .addSubcommand((sub) =>
    withServer(
      sub
        .setName('create')
        .setDescription('Create a game mode lobby')
        .addStringOption((o) => o.setName('name').setDescription('Mode name').setRequired(true))
        .addStringOption((o) =>
          o
            .setName('mode')
            .setDescription('Mode type')
            .setRequired(true)
            .addChoices({ name: 'FFA', value: 'FFA' }, { name: 'TDM', value: 'TDM' }),
        )
        .addStringOption((o) => o.setName('kit').setDescription('Existing external kitname').setRequired(true))
        .addStringOption((o) => scoreChoices(o.setName('score').setDescription('Score needed to win or Unlimited').setRequired(true)))
        .addIntegerOption((o) =>
          o.setName('arena').setDescription('Reusable arena').setRequired(true).setAutocomplete(true),
        ),
    ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('configure')
      .setDescription('Configure kit, score or arena')
      .addIntegerOption((o) => o.setName('id').setDescription('Game ID').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('kit').setDescription('Existing external kitname'))
      .addStringOption((o) => scoreChoices(o.setName('score').setDescription('Score limit or Unlimited')))
      .addIntegerOption((o) => o.setName('arena').setDescription('Reusable arena').setAutocomplete(true)),
  )
  .addSubcommand((sub) => withId(sub.setName('enable').setDescription('Enable a game lobby')))
  .addSubcommand((sub) => withId(sub.setName('disable').setDescription('Disable a game lobby')))
  .addSubcommand((sub) => withId(sub.setName('lobby').setDescription('Open this join lobby')))
  .addSubcommand((sub) => withId(sub.setName('start').setDescription('Start this open lobby')))
  .addSubcommand((sub) => withId(sub.setName('stop').setDescription('Stop this active game')))
  .addSubcommand((sub) =>
    withId(
      sub
        .setName('spawn-set')
        .setDescription('Legacy inline spawn; arenas are preferred')
        .addStringOption((o) =>
          o
            .setName('team')
            .setDescription('Spawn group')
            .setRequired(true)
            .addChoices({ name: 'A / FFA', value: 'A' }, { name: 'B / TDM', value: 'B' }),
        )
        .addStringOption((o) =>
          o.setName('coordinates').setDescription('Coordinates; spaces accepted').setRequired(true),
        ),
    ),
  )
  .addSubcommand((sub) =>
    withServer(
      sub
        .setName('printpos')
        .setDescription('Request the current position of a player')
        .addStringOption((o) => o.setName('player').setDescription('In-game player name').setRequired(true)),
    ),
  )
  .addSubcommand((sub) => withServer(sub.setName('list').setDescription('List configured game modes')))
  .addSubcommand((sub) =>
    withServer(
      sub
        .setName('arena-set-map')
        .setDescription('Attach a map image URL to an arena')
        .addIntegerOption((o) =>
          o.setName('arena').setDescription('Arena').setRequired(true).setAutocomplete(true),
        )
        .addStringOption((o) =>
          o.setName('map_url').setDescription('Public image URL (https)').setRequired(true),
        ),
    ),
  )
  .addSubcommand((sub) => withServer(sub.setName('status').setDescription('Show all enabled game lobbies')))
  .addSubcommand((sub) =>
    sub.setName('forum-set').setDescription('Publish and live-update one Forum post per game')
      .addChannelOption((o) => o.setName('channel').setDescription('Discord Forum channel').setRequired(true)
        .addChannelTypes(ChannelType.GuildForum)),
  )
  .addSubcommand((sub) =>
    withServer(
      sub
        .setName('join')
        .setDescription('Join a selected lobby with your linked account')
        .addIntegerOption((o) =>
          o.setName('game').setDescription('Enabled game lobby').setRequired(true).setAutocomplete(true),
        ),
    ),
  )
  .addSubcommand((sub) => withServer(sub.setName('leave').setDescription('Leave your current lobby')))
  .toJSON();


const ADMIN_SUBCOMMANDS = new Set([
  'arena-create',
  'arena-spawn-add',
  'arena-set-map',
  'arena-list',
  'create',
  'configure',
  'enable',
  'disable',
  'lobby',
  'start',
  'stop',
  'spawn-set',
  'printpos',
  'list',
  'forum-set',
]);

function ownedGame(id: number, guildId: string) {
  const row = getGame(id);
  return row?.guildId === guildId ? row : null;
}
function ownedArena(id: number, guildId: string) {
  const row = getArena(id);
  return row?.guildId === guildId ? row : null;
}

export async function handleGameAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) return interaction.respond([]);
  const focused = interaction.options.getFocused(true);
  const query = String(focused.value ?? '').toLowerCase().trim();
  const serverId = interaction.options.getString('server') ?? undefined;

  if (focused.name === 'server') {
    return interaction.respond(
      listServers(guildId)
        .filter((server) => `${server.id} ${server.label}`.toLowerCase().includes(query))
        .slice(0, 25)
        .map((server) => ({ name: `${server.label} (${server.id})`, value: server.id })),
    );
  }
  if (focused.name === 'arena') {
    return interaction.respond(
      listArenas(guildId, serverId)
        .filter((arena) => `${arena.id} ${arena.name}`.toLowerCase().includes(query))
        .slice(0, 25)
        .map((arena) => ({ name: `#${arena.id} ${arena.name}`, value: arena.id })),
    );
  }
  if (focused.name === 'player') {
    if (!serverId) return interaction.respond([]);
    return interaction.respond(
      listLinkedAccounts(guildId, serverId)
        .map((account: { ingameName: string }) => account.ingameName)
        .filter((name: string) => name.toLowerCase().includes(query))
        .slice(0, 25)
        .map((name: string) => ({ name, value: name })),
    );
  }
  if (focused.name === 'id' || focused.name === 'game') {
    const rows = focused.name === 'game' ? listEnabledGames(guildId, serverId) : listGames(guildId, serverId);
    return interaction.respond(
      rows
        .filter((game) => `${game.id} ${game.name} ${game.mode}`.toLowerCase().includes(query))
        .slice(0, 25)
        .map((game) => ({ name: `#${game.id} ${game.name} · ${game.mode}`, value: game.id })),
    );
  }

  return interaction.respond([]);
}

export async function handleGameCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  const sub = interaction.options.getSubcommand();
  if (ADMIN_SUBCOMMANDS.has(sub) && !(await requireAuthz(interaction, 'admin'))) return;
  const guildId = interaction.guildId;
  if (!guildId) return;
  const serverId = interaction.options.getString('server') ?? '';
  let text = 'OK';

  try {
    if (sub === 'arena-create') {
      const id = createArena({ guildId, serverId, name: interaction.options.getString('name', true), createdBy: interaction.user.id });
      text = `Created reusable arena #${id}. Add spawn points with /game arena-spawn-add.`;
    } else if (sub === 'arena-spawn-add') {
      const arenaId = interaction.options.getInteger('arena', true);
      const team = interaction.options.getString('team', true);
      const player = interaction.options.getString('player', true);
      const arena = ownedArena(arenaId, guildId);
      if (!arena || arena.serverId !== serverId) {
        text = 'Arena not found on this server.';
      } else {
        const response = await rce.sendCommand(guildId, serverId, `printpos "${escapeQuotes(player)}"`);
        const raw = response?.trim() || '';
        let coords = '';
        try {
          coords = canonicalCoordinates(parseCoordinates(raw));
        } catch (error) {
          text = `Could not parse printpos output: "${raw}". ${error instanceof Error ? error.message : ''}`;
        }
        if (coords) {
          const id = addArenaSpawn({ arenaId, team: team as 'A' | 'B', coordinates: coords });
          text = `Spawn #${id} for team ${team} captured at ${coords} from ${player}.`;
        }
      }
    } else if (sub === 'arena-set-map') {
      const arenaId = interaction.options.getInteger('arena', true);
      const mapUrl = interaction.options.getString('map_url', true);
      const arena = ownedArena(arenaId, guildId);
      if (!arena || arena.serverId !== serverId) text = 'Arena not found on this server.';
      else if (!/^https?:\/\//i.test(mapUrl)) text = 'Map URL must start with http:// or https://';
      else {
        setArenaMapUrl(arena.id, mapUrl);
        text = `Arena **${arena.name}** map URL set.`;
      }
    } else if (sub === 'arena-list') {
      const arenas = listArenas(guildId, serverId);
      text = arenas.length === 0
        ? 'No arenas.'
        : arenas
            .map((arena) => {
              const counts = listArenaSpawns(arena.id).reduce<Record<string, number>>((acc, spawn) => {
                acc[spawn.team] = (acc[spawn.team] ?? 0) + 1;
                return acc;
              }, {});
              const countsLabel = Object.entries(counts)
                .map(([t, n]) => `${t}=${n}`)
                .join(', ');
              return `#${arena.id} ${arena.name} · ${countsLabel || 'empty'}`;
            })
            .join('\n');
    } else if (sub === 'create') {
      const arena = ownedArena(interaction.options.getInteger('arena', true), guildId);
      if (!arena || arena.serverId !== serverId) text = 'Arena not found on that server.';
      else {
        const id = createGame({
          guildId,
          serverId,
          name: interaction.options.getString('name', true),
          mode: interaction.options.getString('mode', true) as 'FFA' | 'TDM',
          kitName: interaction.options.getString('kit', true),
          scoreLimit: parseScoreOption(interaction.options.getString('score', true)),
          arenaId: arena.id,
          createdBy: interaction.user.id,
        });
        text = `Created game #${id} using arena ${arena.name}.`;
      }
    } else if (sub === 'configure') {
      const id = interaction.options.getInteger('id', true);
      const current = ownedGame(id, guildId);
      const arenaId = interaction.options.getInteger('arena');
      if (!current) text = 'Game not found.';
      else if (arenaId !== null && !ownedArena(arenaId, guildId)) text = 'Arena not found.';
      else {
        const row = updateGame(id, {
          kitName: interaction.options.getString('kit') ?? undefined,
          scoreLimit: interaction.options.getString('score')
            ? parseScoreOption(interaction.options.getString('score', true))
            : undefined,
          arenaId: arenaId ?? undefined,
        });
        if (row?.enabled) gameModeManager.activate(row);
        if (row) queueGameForumSync(row.id);
        text = `Configured #${id}.`;
      }
    } else if (sub === 'enable' || sub === 'disable') {
      const id = interaction.options.getInteger('id', true);
      const current = ownedGame(id, guildId);
      const row = current ? setGameEnabled(id, sub === 'enable') : null;
      if (row && sub === 'enable') gameModeManager.activate(row);
      if (row && sub === 'disable') gameModeManager.deactivate(row.guildId, row.serverId, row.id);
      if (row && sub === 'disable') setGameLobbyOpen(row.id, false);
      if (row) queueGameForumSync(row.id);
      text = row ? `${sub === 'enable' ? 'Enabled' : 'Disabled'} #${id}.` : 'Game not found.';
    } else if (sub === 'spawn-set') {
      const id = interaction.options.getInteger('id', true);
      const current = ownedGame(id, guildId);
      if (!current) text = 'Game not found.';
      else {
        const coordinates = canonicalCoordinates(parseCoordinates(interaction.options.getString('coordinates', true)));
        const team = interaction.options.getString('team', true);
        updateGame(id, team === 'A' ? { spawnA: coordinates, arenaId: null } : { spawnB: coordinates, arenaId: null });
        text = `Legacy spawn ${team} set to ${coordinates}.`;
      }
    } else if (sub === 'printpos') {
      const player = interaction.options.getString('player', true);
      enqueueCommand({ guildId, serverId, cmd: `printpos "${escapeQuotes(player)}"` });
      text = `Requested position for ${player}. Paste it into arena-spawn-add.`;
    } else if (sub === 'lobby' || sub === 'start' || sub === 'stop') {
      const row = ownedGame(interaction.options.getInteger('id', true), guildId);
      if (!row) text = 'Game not found.';
      else if (!row.enabled && sub !== 'stop') text = 'Enable this game first.';
      else if (sub === 'lobby') {
        gameModeManager.activate(row);
        if (gameModeManager.openLobby(row.guildId, row.serverId, row.id)) {
          setGameLobbyOpen(row.id, true);
          text = 'Lobby opened. Players with linked accounts can now join via the forum Join Game button.';
        } else {
          text = 'Unable to open lobby.';
        }
      } else if (sub === 'start') {
        text = gameModeManager.start(row.guildId, row.serverId, row.id) ? 'Game started.' : 'Open the lobby and confirm players first.';
      } else {
        gameModeManager.stop(row.guildId, row.serverId, row.id);
        setGameLobbyOpen(row.id, false);
        text = 'Game stopped.';
      }
    } else if (sub === 'forum-set') {
      const channel = interaction.options.getChannel('channel', true);
      await configureGameForum(guildId, channel.id);
      text = `Game forum configured: <#${channel.id}>. Existing enabled games are being synchronized.`;
    } else if (sub === 'list') {
      text = listGames(guildId, serverId)
        .map((game) => `#${game.id} ${game.name} ${game.mode} ${game.enabled ? 'enabled' : 'disabled'} · arena #${game.arenaId ?? 'legacy'}`)
        .join('\n') || 'No games.';
    } else if (sub === 'status') {
      text = listEnabledGames(guildId, serverId)
        .map((game) => {
          const status = gameModeManager.status(guildId, serverId, game.id);
          return `#${game.id} ${game.name}: ${status?.state ?? 'enabled'}, players=${status?.players.length ?? 0}`;
        })
        .join('\n') || 'No enabled games.';
    } else {
      const linked = getLinkedAccount(guildId, serverId, interaction.user.id);
      const player = linked?.ingameName;
      if (!player) text = 'Link your account before joining a game mode.';
      else if (sub === 'join') {
        const game = ownedGame(interaction.options.getInteger('game', true), guildId);
        if (!game || !game.enabled || game.serverId !== serverId) text = 'Enabled game not found.';
        else {
          let status = gameModeManager.status(guildId, serverId, game.id);
          if (!status || status.state === 'idle') {
            gameModeManager.activate(game);
            gameModeManager.openLobby(guildId, serverId, game.id);
          }
          const outcome = gameModeManager.joinPlayer(guildId, serverId, game.id, player);
          text = outcome.kind === 'joined'
            ? `${player} joined ${game.name}${outcome.running ? ' while Unlimited is running' : ''}.`
            : outcome.kind === 'already_joined'
              ? `${player} is already in ${game.name}.`
              : 'This match already started. Late join is only allowed for Unlimited matches.';
        }
      } else {
        const game = listEnabledGames(guildId, serverId).find((candidate) =>
          gameModeManager.status(guildId, serverId, candidate.id)?.players.includes(player),
        );
        if (!game) text = `${player} is not in a game.`;
        else {
          const outcome = gameModeManager.leavePlayer(guildId, serverId, game.id, player);
          text = outcome.kind === 'left' ? `${player} left ${game.name}.` : `${player} is not in a game.`;
        }
      }
    }
  } catch (error) {
    text = error instanceof Error ? error.message : 'Game command failed.';
  }
  await interaction.reply({ content: text, ephemeral: true });
}

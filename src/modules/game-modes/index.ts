import { RCEEvent } from 'rce.js';
import type { AnySelectMenuInteraction, ButtonInteraction } from 'discord.js';
import type { ModuleContext } from '../index.js';
import {
  getGame,
  listEnabledGames,
  listGames,
} from '../../db/repositories/game-modes.js';
import { getLinkedAccount } from '../account-link/repository.js';
import {
  gameCommandData,
  handleGameAutocomplete,
  handleGameCommand,
} from './command.js';
import { gameModeManager } from './manager.js';
import { initializeGameForum, queueGameForumSync } from './forum.js';

const HOME_GUILD_ID = process.env.HOME_GUILD_ID ?? '';

export async function handleGameForumJoin(
  interaction: ButtonInteraction | AnySelectMenuInteraction,
): Promise<void> {
  if (!interaction.isButton()) {
    await interaction.reply({ content: 'Unsupported game action.', ephemeral: true });
    return;
  }
  const [prefix, gameIdRaw] = interaction.customId.split(':');
  const gameId = Number(gameIdRaw);
  const guildId = interaction.guildId;
  const game = Number.isInteger(gameId) ? getGame(gameId) : null;
  if (!guildId || !game || game.guildId !== guildId || !game.enabled) {
    await interaction.reply({ content: 'This game is no longer available.', ephemeral: true });
    return;
  }
  const linked = getLinkedAccount(guildId, game.serverId, interaction.user.id);
  if (!linked?.ingameName) {
    await interaction.reply({
      content: 'You must link your in-game account before joining. Run `/account-link link` first.',
      ephemeral: true,
    });
    return;
  }
  let status = gameModeManager.status(guildId, game.serverId, game.id);
  if (!status || status.state === 'idle') {
    gameModeManager.activate(game);
    gameModeManager.openLobby(guildId, game.serverId, game.id);
    status = gameModeManager.status(guildId, game.serverId, game.id);
  }
  const outcome = gameModeManager.joinPlayer(
    guildId,
    game.serverId,
    game.id,
    linked.ingameName,
  );
  if (outcome.kind === 'closed') {
    await interaction.reply({
      content: 'This match already started. Late join is only allowed for Unlimited matches.',
      ephemeral: true,
    });
    queueGameForumSync(game.id);
    return;
  }
  if (outcome.kind === 'already_joined') {
    await interaction.reply({ content: `${linked.ingameName} is already in this game.`, ephemeral: true });
    return;
  }
  await interaction.reply({
    content: `${linked.ingameName} joined ${game.name}${outcome.running ? ' and entered the running Unlimited match' : ''}.`,
    ephemeral: true,
  });
  queueGameForumSync(game.id);
}

export async function handleGameForumLeave(
  interaction: ButtonInteraction | AnySelectMenuInteraction,
): Promise<void> {
  if (!interaction.isButton()) {
    await interaction.reply({ content: 'Unsupported game action.', ephemeral: true });
    return;
  }
  const gameId = Number(interaction.customId.split(':')[1]);
  const guildId = interaction.guildId;
  const game = Number.isInteger(gameId) ? getGame(gameId) : null;
  if (!guildId || !game || game.guildId !== guildId) {
    await interaction.reply({ content: 'This game is no longer available.', ephemeral: true });
    return;
  }
  const linked = getLinkedAccount(guildId, game.serverId, interaction.user.id);
  if (!linked?.ingameName) {
    await interaction.reply({
      content: 'You must link your in-game account before leaving a game.',
      ephemeral: true,
    });
    return;
  }
  const outcome = gameModeManager.leavePlayer(
    guildId,
    game.serverId,
    game.id,
    linked.ingameName,
  );
  if (outcome.kind !== 'left') {
    await interaction.reply({
      content: `${linked.ingameName} is not in this game.`,
      ephemeral: true,
    });
    queueGameForumSync(game.id);
    return;
  }
  await interaction.reply({ content: `${linked.ingameName} left ${game.name}.`, ephemeral: true });
  queueGameForumSync(game.id);
}

export async function handleGameForumRefresh(
  interaction: ButtonInteraction | AnySelectMenuInteraction,
): Promise<void> {
  if (!interaction.isButton()) {
    await interaction.reply({ content: 'Unsupported game action.', ephemeral: true });
    return;
  }
  const gameId = Number(interaction.customId.split(':')[1]);
  const game = Number.isInteger(gameId) ? getGame(gameId) : null;
  if (!interaction.guildId || !game || game.guildId !== interaction.guildId) {
    await interaction.reply({ content: 'This game is no longer available.', ephemeral: true });
    return;
  }
  queueGameForumSync(gameId);
  await interaction.reply({ content: 'Listing refreshed.', ephemeral: true });
}

export async function handleGameForumAction(
  interaction: ButtonInteraction | AnySelectMenuInteraction,
): Promise<void> {
  const prefix = interaction.customId.split(':')[0];
  if (prefix === 'game-join') return handleGameForumJoin(interaction);
  if (prefix === 'game-leave') return handleGameForumLeave(interaction);
  if (prefix === 'game-refresh') return handleGameForumRefresh(interaction);
  await interaction.reply({ content: 'Unsupported game action.', ephemeral: true });
}

export function register(ctx: ModuleContext): void {
  initializeGameForum(ctx.client, (guildId, serverId, gameId) =>
    gameModeManager.status(guildId, serverId, gameId),
  );
  ctx.addCommand('game', gameCommandData, handleGameCommand);
  ctx.addAutocomplete('game', handleGameAutocomplete);
  ctx.addComponent('game-join', handleGameForumJoin);
  ctx.addComponent('game-leave', handleGameForumLeave);
  ctx.addComponent('game-refresh', handleGameForumRefresh);
  const enabledGames = listEnabledGames(HOME_GUILD_ID);
  for (const game of enabledGames) {
    gameModeManager.activate(game);
    if (game.lobbyOpen) gameModeManager.openLobby(game.guildId, game.serverId, game.id);
  }
  const reconcileForum = () => {
    for (const game of listEnabledGames(HOME_GUILD_ID)) queueGameForumSync(game.id);
  };
  if (ctx.client.isReady()) reconcileForum();
  else ctx.client.once('clientReady', reconcileForum);

  ctx.rce.on(RCEEvent.PlayerKill, (raw: any) => {
    const identifier = raw?.server?.identifier;
    if (!identifier) return;
    const [guildId, serverId] = String(identifier).split(':', 2);
    gameModeManager.playerKill(guildId, serverId, raw);
  });
  ctx.rce.on(RCEEvent.PlayerRespawned, (raw: any) => {
    const identifier = raw?.server?.identifier;
    if (!identifier) return;
    const [guildId, serverId] = String(identifier).split(':', 2);
    gameModeManager.playerRespawned(guildId, serverId, raw);
  });
  ctx.log.info('game mode manager registered');
}

export { gameModeManager } from './manager.js';

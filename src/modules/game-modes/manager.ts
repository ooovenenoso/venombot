import {
  listArenaSpawns,
  UNLIMITED_SCORE,
  type GameRow,
} from '../../db/repositories/game-modes.js';
import { escapeQuotes } from '../../discord/escape.js';
import { enqueueCommand } from '../command-queue.js';
import { quickChatEnumFromWireMessage } from '../kits/quickchat-catalog.js';
import { queueGameForumSync } from './forum.js';
import {
  canonicalCoordinates,
  GAME_QUICKCHATS,
  GameRuntime,
  parseCoordinates,
} from './runtime.js';

type Slot = { game: GameRow; runtime: GameRuntime };
type ActivatableGame = Omit<GameRow, 'arenaId' | 'joinQuickchat'> &
  Partial<Pick<GameRow, 'arenaId' | 'joinQuickchat'>>;
const serverKey = (guildId: string, serverId: string) => `${guildId}:${serverId}`;
const pendingKey = (guildId: string, serverId: string, player: string) =>
  `${guildId}:${serverId}:${player.toLowerCase()}`;

export class GameModeManager {
  private readonly active = new Map<string, Map<number, Slot>>();
  private readonly pendingGameByPlayer = new Map<string, number>();
  private readonly respawnSuppressedUntil = new Map<string, number>();

  private respawnKey(guildId: string, serverId: string, player: string): string {
    return `${guildId}:${serverId}:${player.toLowerCase()}`;
  }

  private teleportAndKit(guildId: string, serverId: string, slot: Slot, player: string, coordinates: string): void {
    // Rust emits PlayerRespawned after global.teleportpos. Suppress that
    // synthetic event so it cannot recursively teleport the player forever.
    this.respawnSuppressedUntil.set(this.respawnKey(guildId, serverId, player), Date.now() + 6_000);
    enqueueCommand({
      guildId,
      serverId,
      cmd: `global.teleportpos ${coordinates} "${escapeQuotes(player)}"`,
    });
    if (slot.game.kitName) {
      enqueueCommand({
        guildId,
        serverId,
        cmd: `kit givetoplayer "${escapeQuotes(slot.game.kitName)}" "${escapeQuotes(player)}"`,
      });
    }
  }

  private serverSlots(guildId: string, serverId: string): Map<number, Slot> {
    const key = serverKey(guildId, serverId);
    let slots = this.active.get(key);
    if (!slots) {
      slots = new Map();
      this.active.set(key, slots);
    }
    return slots;
  }

  private slot(guildId: string, serverId: string, gameId?: number): Slot | undefined {
    const slots = this.active.get(serverKey(guildId, serverId));
    if (!slots) return undefined;
    return gameId === undefined ? [...slots.values()][0] : slots.get(gameId);
  }

  activate(game: ActivatableGame): void {
    if (!game.enabled) throw new Error('Game is disabled');
    const normalized: GameRow = {
      ...game,
      arenaId: game.arenaId ?? null,
      joinQuickchat: game.joinQuickchat ?? GAME_QUICKCHATS.join,
    };
    const slots = this.serverSlots(game.guildId, game.serverId);
    const existing = slots.get(game.id);
    if (existing) {
      existing.game = normalized;
      queueGameForumSync(game.id);
      return;
    }
    slots.set(game.id, {
      game: normalized,
      runtime: new GameRuntime({ id: game.id, mode: game.mode, scoreLimit: game.scoreLimit }),
    });
    queueGameForumSync(game.id);
  }

  deactivate(guildId: string, serverId: string, gameId?: number): void {
    const key = serverKey(guildId, serverId);
    if (gameId === undefined) this.active.delete(key);
    else this.active.get(key)?.delete(gameId);
    for (const [playerKey, pendingId] of this.pendingGameByPlayer) {
      if (pendingId === gameId || gameId === undefined) this.pendingGameByPlayer.delete(playerKey);
    }
  }

  private say(guildId: string, serverId: string, text: string, color = 'orange'): void {
    enqueueCommand({
      guildId,
      serverId,
      cmd: `say <color=${color}>${escapeQuotes(text)}</color>`,
    });
  }

  openLobby(guildId: string, serverId: string, gameId?: number): boolean {
    const slot = this.slot(guildId, serverId, gameId);
    if (!slot) return false;
    slot.runtime.openLobby();
    this.say(
      guildId,
      serverId,
      `${slot.game.name} lobby open. Linked players can join from the Discord game forum.`,
      'cyan',
    );
    queueGameForumSync(slot.game.id);
    return true;
  }

  joinPlayer(
    guildId: string,
    serverId: string,
    gameId: number,
    player: string,
  ): { kind: 'joined' | 'already_joined' | 'closed'; running?: boolean; count?: number } {
    const slot = this.slot(guildId, serverId, gameId);
    if (!slot) return { kind: 'closed' };
    const status = slot.runtime.status();
    const runningAllowed = status.state === 'running' && slot.game.scoreLimit === UNLIMITED_SCORE;
    if (status.state !== 'lobby' && !runningAllowed) return { kind: 'closed' };
    const outcome = slot.runtime.joinPlayer(player, runningAllowed);
    if (outcome.kind === 'invalid') return { kind: 'closed' };
    if (outcome.kind === 'already_joined') {
      return { kind: 'already_joined', running: outcome.running, count: outcome.count };
    }
    this.pendingGameByPlayer.delete(pendingKey(guildId, serverId, player));
    if (outcome.running) {
      const groups = this.spawnGroups(slot.game);
      const current = slot.runtime.status();
      const blue = slot.game.mode === 'TDM' && current.teams.blue.includes(player);
      const pool = blue ? groups.b : groups.a;
      if (pool.length) {
        const coordinates = canonicalCoordinates(
          parseCoordinates(pool[Math.floor(Math.random() * pool.length)]),
        );
        this.teleportAndKit(guildId, serverId, slot, player, coordinates);
      }
    }
    this.say(guildId, serverId, `${player} joined ${slot.game.name}. Players: ${outcome.count}.`, 'green');
    queueGameForumSync(slot.game.id);
    return { kind: 'joined', running: outcome.running, count: outcome.count };
  }

  leavePlayer(
    guildId: string,
    serverId: string,
    gameId: number,
    player: string,
  ): { kind: 'left' | 'not_joined' | 'closed'; count?: number } {
    const slot = this.slot(guildId, serverId, gameId);
    if (!slot) return { kind: 'closed' };
    const outcome = slot.runtime.leavePlayer(player);
    this.pendingGameByPlayer.delete(pendingKey(guildId, serverId, player));
    if (outcome.kind === 'not_joined') return { kind: 'not_joined', count: outcome.count };
    this.say(guildId, serverId, `${player} left ${slot.game.name}. Players: ${outcome.count}.`, 'yellow');
    queueGameForumSync(slot.game.id);
    return { kind: 'left', count: outcome.count };
  }

  private quickchatLabel(enumName: string): string {
    if (enumName === 'NEED_Wood') return 'Need: Wood';
    return enumName.replace('_', ': ').replaceAll('_', ' ');
  }

  claimsQuickChat(
    guildId: string,
    serverId: string,
    rawMessage: string,
    player?: string,
  ): boolean {
    const message = quickChatEnumFromWireMessage(rawMessage);
    const slots = [...(this.active.get(serverKey(guildId, serverId))?.values() ?? [])];
    if (slots.some((slot) => slot.runtime.status().state === 'lobby' && slot.game.joinQuickchat === message)) {
      return true;
    }
    if (!player) return false;
    const playerKey = pendingKey(guildId, serverId, player);
    if (message === GAME_QUICKCHATS.confirm || message === GAME_QUICKCHATS.cancel) {
      return this.pendingGameByPlayer.has(playerKey);
    }
    if (message === GAME_QUICKCHATS.leave) {
      return (
        this.pendingGameByPlayer.has(playerKey) ||
        slots.some((slot) => slot.runtime.status().players.includes(player))
      );
    }
    return false;
  }

  quickChat(
    guildId: string,
    serverId: string,
    event: { message: string; player: { ign: string } },
  ): void {
    const message = quickChatEnumFromWireMessage(event.message);
    const slots = this.active.get(serverKey(guildId, serverId));
    if (!slots) return;
    const playerKey = pendingKey(guildId, serverId, event.player.ign);

    let slot: Slot | undefined;
    if (message === GAME_QUICKCHATS.confirm || message === GAME_QUICKCHATS.cancel) {
      const pendingId = this.pendingGameByPlayer.get(playerKey);
      slot = pendingId === undefined ? undefined : slots.get(pendingId);
    } else if (message === GAME_QUICKCHATS.leave) {
      const pendingId = this.pendingGameByPlayer.get(playerKey);
      slot = pendingId === undefined ? undefined : slots.get(pendingId);
      slot ??= [...slots.values()].find((candidate) =>
        candidate.runtime.status().players.includes(event.player.ign),
      );
    } else {
      slot = [...slots.values()].find(
        (candidate) =>
          candidate.runtime.status().state === 'lobby' && candidate.game.joinQuickchat === message,
      );
    }
    if (!slot) return;

    const outcome = slot.runtime.quickChat(
      message === slot.game.joinQuickchat ? GAME_QUICKCHATS.join : message,
      event.player.ign,
    );
    if (outcome.kind === 'pending_join') {
      this.pendingGameByPlayer.set(playerKey, slot.game.id);
      this.say(
        guildId,
        serverId,
        `${event.player.ign}: confirm ${slot.game.name} with Response: Yes or cancel with Response: No.`,
        'yellow',
      );
    } else if (outcome.kind === 'joined') {
      this.pendingGameByPlayer.delete(playerKey);
      this.say(
        guildId,
        serverId,
        `${event.player.ign} joined ${slot.game.name}. Players: ${outcome.count}.`,
        'green',
      );
    } else if (outcome.kind === 'left') {
      this.pendingGameByPlayer.delete(playerKey);
      this.say(
        guildId,
        serverId,
        `${event.player.ign} left ${slot.game.name}. Players: ${outcome.count}.`,
        'yellow',
      );
    } else if (outcome.kind === 'cancelled') {
      this.pendingGameByPlayer.delete(playerKey);
      this.say(guildId, serverId, `${event.player.ign} cancelled ${slot.game.name}.`, 'yellow');
    }
    if (outcome.kind !== 'ignored') queueGameForumSync(slot.game.id);
  }

  private spawnGroups(game: GameRow): { a: string[]; b: string[] } {
    if (game.arenaId != null) {
      const spawns = listArenaSpawns(game.arenaId);
      return {
        a: spawns.filter((spawn) => spawn.team === 'A').map((spawn) => spawn.coordinates),
        b: spawns.filter((spawn) => spawn.team === 'B').map((spawn) => spawn.coordinates),
      };
    }
    return {
      a: game.spawnA ? [game.spawnA] : [],
      b: game.spawnB ? [game.spawnB] : [],
    };
  }

  start(guildId: string, serverId: string, gameId?: number): boolean {
    const slot = this.slot(guildId, serverId, gameId);
    if (!slot) return false;
    const groups = this.spawnGroups(slot.game);
    if (!groups.a.length) throw new Error('Missing configured spawn A / FFA');
    if (slot.game.mode === 'TDM' && !groups.b.length) {
      throw new Error('Missing configured spawn B for TDM');
    }
    const spawnA = groups.a.map((value) => canonicalCoordinates(parseCoordinates(value)));
    const spawnB = groups.b.map((value) => canonicalCoordinates(parseCoordinates(value)));

    const outcome = slot.runtime.start();
    if (outcome.kind !== 'start') return false;
    this.say(guildId, serverId, `${slot.game.name} Starting: 3, 2, 1.`, 'yellow');
    let aIndex = 0;
    let bIndex = 0;
    for (const player of outcome.players) {
      const blue = slot.game.mode === 'TDM' && outcome.teams.blue.includes(player);
      const coordinates = blue
        ? spawnB[bIndex++ % spawnB.length]
        : spawnA[aIndex++ % spawnA.length];
      this.teleportAndKit(guildId, serverId, slot, player, coordinates);
    }
    this.say(
      guildId,
      serverId,
      `${slot.game.name} started with ${outcome.players.length} players.`,
      'green',
    );
    queueGameForumSync(slot.game.id);
    return true;
  }

  stop(guildId: string, serverId: string, gameId?: number): boolean {
    const slot = this.slot(guildId, serverId, gameId);
    if (!slot) return false;
    slot.runtime.stop();
    this.say(guildId, serverId, `${slot.game.name} stopped.`, 'red');
    queueGameForumSync(slot.game.id);
    return true;
  }

  playerKill(
    guildId: string,
    serverId: string,
    payload: {
      killer?: { ign?: string; name?: string; type?: string };
      victim?: { ign?: string; name?: string; type?: string };
    },
  ): void {
    const killer = String(payload.killer?.ign ?? payload.killer?.name ?? '');
    const victim = String(payload.victim?.ign ?? payload.victim?.name ?? '');
    const cause = String(payload.killer?.type ?? '');
    const slots = this.active.get(serverKey(guildId, serverId));
    if ([...(slots?.values() ?? [])].some((candidate) => {
      const status = candidate.runtime.status();
      return status.state === 'running' && status.players.includes(victim);
    })) {
      // A genuine death must override any short suppression left by a recent
      // spawn teleport, otherwise a very fast death could miss its respawn.
      this.respawnSuppressedUntil.delete(this.respawnKey(guildId, serverId, victim));
    }
    const slot = [...(slots?.values() ?? [])].find((candidate) => {
      const status = candidate.runtime.status();
      return status.state === 'running' && status.players.includes(killer) && status.players.includes(victim);
    });
    if (!slot) return;
    const outcome = slot.runtime.kill(killer, victim, cause);
    if (outcome.kind === 'score') {
      this.say(guildId, serverId, `${slot.game.name}: ${outcome.scorer} scored. Score: ${outcome.score}.`, 'yellow');
    } else if (outcome.kind === 'winner') {
      this.say(guildId, serverId, `${slot.game.name} Winner: ${outcome.winner}. Final score: ${outcome.score}.`, 'green');
    }
    if (outcome.kind === 'score' || outcome.kind === 'winner') queueGameForumSync(slot.game.id);
  }

  playerRespawned(
    guildId: string,
    serverId: string,
    payload: { player?: { ign?: string; name?: string } },
  ): void {
    const player = String(payload.player?.ign ?? payload.player?.name ?? '');
    if (!player) return;
    const respawnKey = this.respawnKey(guildId, serverId, player);
    const suppressedUntil = this.respawnSuppressedUntil.get(respawnKey) ?? 0;
    if (Date.now() < suppressedUntil) return;
    this.respawnSuppressedUntil.delete(respawnKey);
    const slots = this.active.get(serverKey(guildId, serverId));
    if (!slots) return;
    const candidates = [...slots.values()].filter((slot) => {
      const status = slot.runtime.status();
      return status.state === 'running' && status.players.includes(player);
    });
    if (candidates.length === 0) return;
    const groups = this.spawnGroups(candidates[0].game);
    for (const slot of candidates) {
      const status = slot.runtime.status();
      const team =
        slot.game.mode === 'TDM'
          ? status.teams.red.includes(player)
            ? 'red'
            : status.teams.blue.includes(player)
              ? 'blue'
              : null
          : 'ffa';
      const pool = team === 'blue' ? groups.b : groups.a;
      if (!pool.length) continue;
      const coords = canonicalCoordinates(parseCoordinates(pool[Math.floor(Math.random() * pool.length)]));
      this.teleportAndKit(guildId, serverId, slot, player, coords);
    }
  }

  status(guildId: string, serverId: string, gameId?: number) {
    return this.slot(guildId, serverId, gameId)?.runtime.status() ?? null;
  }
}

export const gameModeManager = new GameModeManager();

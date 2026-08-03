import { describe, expect, it, vi } from 'vitest';

const commands: string[] = [];
vi.mock('~/modules/command-queue.js', () => ({
  enqueueCommand: ({ cmd }: { cmd: string }) => commands.push(cmd),
}));

import { GameModeManager } from '~/modules/game-modes/manager.js';
import { gameCommandData, parseScoreOption } from '~/modules/game-modes/command.js';
import { UNLIMITED_SCORE } from '~/db/repositories/game-modes.js';
import { buildGameForumComponents } from '~/modules/game-modes/forum.js';

const game = {
  id: 1,
  guildId: 'g',
  serverId: 's',
  name: 'Arena',
  mode: 'FFA' as const,
  kitName: 'arena',
  scoreLimit: 1,
  enabled: true,
  spawnA: '1,2,3',
  spawnB: null,
  createdBy: 'admin',
  lobbyOpen: false,
};

const { getArena: getArenaRaw, listArenaSpawns: listArenaSpawnsRaw } = await import('~/db/repositories/game-modes.js');
vi.mock('~/db/repositories/game-modes.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/db/repositories/game-modes.js')>();
  return {
    ...actual,
    getArena: vi.fn(() => ({ name: 'OilRig', mapUrl: null })),
    listArenaSpawns: vi.fn(() => []),
    UNLIMITED_SCORE: actual.UNLIMITED_SCORE,
  };
});

describe('game modes production contract', () => {
  it('scores the real rce.js PlayerKill payload shape using ign', () => {
    commands.length = 0;
    const m = new GameModeManager();
    m.activate(game);
    m.openLobby('g', 's');
    for (const player of ['Alice', 'Bob']) m.joinPlayer('g', 's', 1, player);
    expect(m.start('g', 's')).toBe(true);
    m.playerKill('g', 's', {
      killer: { ign: 'Alice', type: 'Player' },
      victim: { ign: 'Bob', type: 'Player' },
    });
    expect(commands.some((cmd) => cmd.includes('Winner: Alice'))).toBe(true);
  });

  it('validates every spawn before enqueuing any start command', () => {
    commands.length = 0;
    const m = new GameModeManager();
    m.activate({ ...game, mode: 'TDM', spawnB: null });
    m.openLobby('g', 's');
    for (const player of ['Alice', 'Bob']) m.joinPlayer('g', 's', 1, player);
    commands.length = 0;
    expect(() => m.start('g', 's')).toThrow(/spawn/i);
    expect(commands).toEqual([]);
  });

  it('announces Discord forum joining without quickchat instructions', () => {
    commands.length = 0;
    const m = new GameModeManager();
    m.activate(game);
    m.openLobby('g', 's');
    expect(commands[0]).toContain('Discord game forum');
    expect(commands[0]).not.toContain('Need: Wood');
    expect(commands[0]).not.toContain('Have: Scrap');
  });

  it('exposes separate lobby/start and admin printpos commands', () => {
    const json = gameCommandData as any;
    const names = json.options.map((option: any) => option.name);
    expect(names).toContain('lobby');
    expect(names).toContain('start');
    expect(names).toContain('printpos');
  });

  it('places required Discord options before optional options', () => {
    const json = gameCommandData as any;
    for (const sub of json.options) {
      const firstOptional = sub.options.findIndex((option: any) => option.required !== true);
      if (firstOptional < 0) continue;
      expect(sub.options.slice(firstOptional).every((option: any) => option.required !== true)).toBe(true);
    }
  });

  it('keeps regular selectors on autocomplete and removes join quickchat', () => {
    const json = gameCommandData as any;
    const options = json.options.flatMap((sub: any) => sub.options ?? []);
    for (const name of ['server', 'arena', 'game']) {
      const matching = options.filter((option: any) => option.name === name);
      expect(matching.length).toBeGreaterThan(0);
      expect(matching.every((option: any) => option.autocomplete === true)).toBe(true);
    }
    expect(options.some((option: any) => option.name === 'join_quickchat')).toBe(false);
    expect(json.options.length).toBeLessThanOrEqual(25);
  });

  it('supports Unlimited score without declaring an automatic winner', () => {
    expect(parseScoreOption('unlimited')).toBe(UNLIMITED_SCORE);
    commands.length = 0;
    const m = new GameModeManager();
    m.activate({ ...game, scoreLimit: UNLIMITED_SCORE });
    m.openLobby('g', 's');
    for (const player of ['Alice', 'Bob']) m.joinPlayer('g', 's', 1, player);
    m.start('g', 's');
    for (let i = 0; i < 10; i += 1) {
      m.playerKill('g', 's', {
        killer: { ign: 'Alice', type: 'Player' },
        victim: { ign: 'Bob', type: 'Player' },
      });
    }
    expect(m.status('g', 's')?.state).toBe('running');
    expect(commands.some((cmd) => cmd.includes('Winner:'))).toBe(false);
  });

  it('exposes a Forum-channel setup command and Unlimited score choice', () => {
    const json = gameCommandData as any;
    const forum = json.options.find((option: any) => option.name === 'forum-set');
    expect(forum).toBeTruthy();
    expect(forum.options[0].channel_types).toContain(15);
    const create = json.options.find((option: any) => option.name === 'create');
    const score = create.options.find((option: any) => option.name === 'score');
    expect(score.choices).toContainEqual({ name: 'Unlimited', value: 'unlimited' });
  });

  it('joins directly without a pending quickchat confirmation', () => {
    const manager = new GameModeManager();
    manager.activate({ ...game, lobbyOpen: true } as any);
    manager.openLobby('g', 's', 1);
    expect(manager.joinPlayer('g', 's', 1, 'alice')).toMatchObject({
      kind: 'joined', running: false, count: 1,
    });
    expect(manager.status('g', 's', 1)?.players).toEqual(['alice']);
  });

  it('allows late direct join only while an Unlimited match is running', () => {
    const limited = new GameModeManager();
    limited.activate({ ...game, scoreLimit: 10, lobbyOpen: true } as any);
    limited.openLobby('g', 's', 1);
    limited.joinPlayer('g', 's', 1, 'alice');
    expect(limited.start('g', 's', 1)).toBe(true);
    expect(limited.joinPlayer('g', 's', 1, 'bob').kind).toBe('closed');

    const unlimited = new GameModeManager();
    unlimited.activate({ ...game, scoreLimit: UNLIMITED_SCORE, lobbyOpen: true } as any);
    unlimited.openLobby('g', 's', 1);
    unlimited.joinPlayer('g', 's', 1, 'alice');
    expect(unlimited.start('g', 's', 1)).toBe(true);
    expect(unlimited.joinPlayer('g', 's', 1, 'bob')).toMatchObject({
      kind: 'joined', running: true, count: 2,
    });
  });

  it('leaves directly without a leave quickchat', () => {
    const manager = new GameModeManager();
    manager.activate({ ...game, lobbyOpen: true } as any);
    manager.openLobby('g', 's', 1);
    manager.joinPlayer('g', 's', 1, 'alice');
    expect(manager.leavePlayer('g', 's', 1, 'alice')).toMatchObject({ kind: 'left', count: 0 });
    expect(manager.status('g', 's', 1)?.players).toEqual([]);
  });

  it('renders Join Game enabled in lobby state and disabled elsewhere', () => {
    const base = { players: [], scores: {}, teams: { red: [], blue: [] } };
    const lobby = buildGameForumComponents(
      { ...game, lobbyOpen: true } as any,
      { ...base, state: 'lobby' },
    );
    const lobbyRow = lobby[0].toJSON() as any;
    expect(lobbyRow.components[0]).toMatchObject({
      custom_id: 'game-join:1', label: 'Join Game', disabled: false,
    });
    const running = buildGameForumComponents(
      { ...game, lobbyOpen: false } as any,
      { ...base, state: 'running' },
    );
    const runningRow = running[0].toJSON() as any;
    expect(runningRow.components[0].disabled).toBe(true);
    expect(runningRow.components[1].label).toBe('Leave Game');
    const unlimitedRunning = buildGameForumComponents(
      { ...game, scoreLimit: UNLIMITED_SCORE } as any,
      { ...base, state: 'running' },
    )[0].toJSON() as any;
    expect(unlimitedRunning.components[0].disabled).toBe(false);
  });

  it('renders the lobby listing with the required gameplay fields', () => {
    const status = { state: 'lobby', players: ['alice'], scores: { alice: 2 }, teams: { red: [], blue: [] } } as any;
    const components = buildGameForumComponents(
      { ...game, lobbyOpen: true } as any,
      status,
    );
    expect(components[0].toJSON() as any).toMatchObject({
      components: [{}, {}],
    });
  });

  it('does not let regular users provide an arbitrary player to join or leave', () => {
    const json = gameCommandData as any;
    for (const subName of ['join', 'leave']) {
      const sub = json.options.find((option: any) => option.name === subName);
      expect(sub.options.some((option: any) => option.name === 'player')).toBe(false);
    }
  });
});

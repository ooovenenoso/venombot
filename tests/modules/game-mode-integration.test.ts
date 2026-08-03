import { beforeEach, describe, expect, it, vi } from 'vitest';

const commands: string[] = [];
vi.mock('~/modules/command-queue.js', () => ({
  enqueueCommand: ({ cmd }: { cmd: string }) => commands.push(cmd),
}));
import { GameModeManager } from '~/modules/game-modes/manager.js';

const game = {
  id: 1,
  guildId: 'g',
  serverId: 's',
  name: 'Arena',
  mode: 'FFA' as const,
  kitName: 'external-kit',
  scoreLimit: 1,
  enabled: true,
  spawnA: 'Position: ( 1, 2, 3 )',
  spawnB: null,
  createdBy: 'a',
  lobbyOpen: false,
};

beforeEach(() => commands.length = 0);

describe('GameModeManager integration', () => {
  it('announces direct forum join/leave and lifecycle with colored emoji-free say', () => {
    const manager = new GameModeManager();
    manager.activate(game);
    manager.openLobby('g', 's');
    manager.joinPlayer('g', 's', 1, 'Alice');
    manager.leavePlayer('g', 's', 1, 'Alice');
    manager.joinPlayer('g', 's', 1, 'Alice');
    manager.start('g', 's');
    manager.stop('g', 's');
    const says = commands.filter((cmd) => cmd.startsWith('say '));
    for (const expected of ['lobby open', 'joined', 'left', 'Starting', 'started', 'stopped']) {
      expect(says.some((cmd) => cmd.includes(expected))).toBe(true);
    }
    expect(says.every((cmd) => cmd.includes('<color=') && !/[\u{1F300}-\u{1FAFF}]/u.test(cmd))).toBe(true);
    expect(says.some((cmd) => /Need:|Have:|Response:/i.test(cmd))).toBe(false);
  });

  it('teleports then gives only the external kit at start and scores Player cause', () => {
    const manager = new GameModeManager();
    manager.activate(game);
    manager.openLobby('g', 's');
    manager.joinPlayer('g', 's', 1, 'Alice');
    manager.joinPlayer('g', 's', 1, 'Bob');
    manager.start('g', 's');
    expect(commands).toContain('global.teleportpos 1,2,3 "Alice"');
    expect(commands).toContain('kit givetoplayer "external-kit" "Alice"');
    expect(commands.some((cmd) => /inventory|item |spawnitem/i.test(cmd))).toBe(false);
    manager.playerKill('g', 's', {
      killer: { name: 'Alice', type: 'Player' },
      victim: { name: 'Bob', type: 'Player' },
    });
    expect(commands.some((cmd) => cmd.includes('Winner: Alice'))).toBe(true);
  });

  it('does not require or claim quickchats for game participation', () => {
    const manager = new GameModeManager();
    manager.activate(game);
    manager.openLobby('g', 's');
    expect(manager.status('g', 's', 1)?.players).toEqual([]);
    expect(manager.joinPlayer('g', 's', 1, 'Alice').kind).toBe('joined');
    expect(manager.status('g', 's', 1)?.players).toEqual(['Alice']);
  });

  it('does not reset an existing lobby when the same enabled game is activated again', () => {
    const manager = new GameModeManager();
    manager.activate(game);
    manager.openLobby('g', 's');
    manager.joinPlayer('g', 's', 1, 'Alice');
    manager.activate(game);
    expect(manager.status('g', 's')?.players).toEqual(['Alice']);
  });
});

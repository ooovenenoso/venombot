import { beforeEach, describe, expect, it, vi } from 'vitest';

const { enqueueCommand, sendCommand } = vi.hoisted(() => ({
  enqueueCommand: vi.fn(),
  sendCommand: vi.fn(async () => ''),
}));

vi.mock('~/modules/command-queue.js', () => ({ enqueueCommand }));
vi.mock('~/rce/bridge.js', () => ({ rce: { sendCommand } }));

import { GameModeManager } from '../../src/modules/game-modes/manager.js';

const GUILD = 'g1';
const SERVER = 'main';

beforeEach(() => {
  enqueueCommand.mockClear();
});

describe('GameModeManager.playerRespawned', () => {
  it('teleports and reissues kit when the respawning player belongs to a running game', () => {
    const manager = new GameModeManager();
    const game = {
      id: 1,
      guildId: GUILD,
      serverId: SERVER,
      name: 'OilRig',
      mode: 'FFA' as const,
      kitName: 'pvp',
      scoreLimit: 10,
      spawnA: '0,0,0',
      spawnB: null,
      enabled: true,
      createdBy: 'owner',
      lobbyOpen: false,
      arenaId: null,
      joinQuickchat: 'NEED_Wood',
    };
    manager.activate(game);
    const opened = manager.openLobby(GUILD, SERVER);
    expect(opened).toBe(true);
    manager.quickChat(GUILD, SERVER, { message: 'NEED_Wood', player: { ign: 'SamplePlayer' } });
    manager.quickChat(GUILD, SERVER, { message: 'RESPONSES_Yes', player: { ign: 'SamplePlayer' } });
    expect(manager.start(GUILD, SERVER)).toBe(true);
    enqueueCommand.mockClear();

    manager.playerKill(GUILD, SERVER, {
      killer: { ign: 'Scientist', type: 'NPC' },
      victim: { ign: 'SamplePlayer', type: 'Player' },
    });
    manager.playerRespawned(GUILD, SERVER, { player: { ign: 'SamplePlayer' } });
    manager.playerRespawned(GUILD, SERVER, { player: { ign: 'SamplePlayer' } });

    const cmds = enqueueCommand.mock.calls.map(([arg]) => arg.cmd);
    expect(cmds.filter((cmd) => cmd.startsWith('global.teleportpos 0,0,0 "SamplePlayer"'))).toHaveLength(1);
    expect(cmds.filter((cmd) => cmd === 'kit givetoplayer "pvp" "SamplePlayer"')).toHaveLength(1);
  });

  it('does nothing if the respawned player is not part of any active game', () => {
    const manager = new GameModeManager();
    const game = {
      id: 2,
      guildId: GUILD,
      serverId: SERVER,
      name: 'Noobs',
      mode: 'FFA' as const,
      kitName: 'starter',
      scoreLimit: 5,
      spawnA: '1,2,3',
      spawnB: null,
      enabled: true,
      createdBy: 'owner',
      lobbyOpen: false,
      arenaId: null,
      joinQuickchat: 'NEED_Stone',
    };
    manager.activate(game);
    manager.openLobby(GUILD, SERVER);
    manager.quickChat(GUILD, SERVER, { message: 'NEED_Stone', player: { ign: 'a' } });
    manager.quickChat(GUILD, SERVER, { message: 'RESPONSES_Yes', player: { ign: 'a' } });
    manager.start(GUILD, SERVER);
    enqueueCommand.mockClear();

    manager.playerRespawned(GUILD, SERVER, { player: { ign: 'intruder' } });
    expect(enqueueCommand).not.toHaveBeenCalled();
  });
});

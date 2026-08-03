/**
 * Tests for the public /killfeed command flow.
 */
import { describe, it, beforeEach, expect, vi } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  insertKill,
  type KillRow,
} from '~/modules/killfeed/repository.js';
import { handleKillfeed } from '~/modules/killfeed/command.js';

vi.mock('~/rce/bridge.js', () => ({
  rce: {
    sendCommand: vi.fn().mockResolvedValue('ok'),
    getManager: () => ({ getServers: () => [] }),
  },
}));

vi.mock('discord.js', async () => {
  const actual = await vi.importActual<typeof import('discord.js')>('discord.js');
  return {
    ...actual,
    WebhookClient: vi.fn().mockImplementation(() => ({
      send: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn(),
    })),
  };
});

const TEST_DB = '/tmp/rb-killfeed-cmd-test.sqlite';
const GUILD = '555555555555555555';
const SERVER = 'main';

function seed(): void {
  const db = getDatabase();
  db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
  db.prepare(
    'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(SERVER, GUILD, 'Main Server Server', '127.0.0.1', 28000, 'pw');
}

function kill(overrides: Partial<KillRow> = {}): KillRow {
  return {
    guildId: GUILD,
    serverId: SERVER,
    killedAt: Date.now() - 1000,
    victimIgn: 'Alice',
    victimType: 'Player',
    victimId: null,
    victimDiscordId: null,
    victimDiscordTag: null,
    killerIgn: 'Bob',
    killerType: 'Player',
    killerId: null,
    killerDiscordId: null,
    killerDiscordTag: null,
    ...overrides,
  };
}

function fakeInteraction(sub: string, opts: Record<string, string | null> = {}): any {
  const showModal = vi.fn();
  const reply = vi.fn().mockResolvedValue(undefined);
  return {
    guildId: GUILD,
    user: { id: 'u1', tag: 'tester#0001' },
    options: {
      getSubcommand: vi.fn().mockReturnValue(sub),
      getString: (n: string) => (n in opts ? opts[n] : null),
    },
    showModal,
    reply,
  };
}

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  seed();
});

// ────────── /killfeed stats ──────────

describe('/killfeed stats', () => {
  it('shows kills, deaths, K/D, top killers and top victims', async () => {
    insertKill(kill({ victimIgn: 'Alice', killerIgn: 'Bob' }));
    insertKill(kill({ victimIgn: 'Alice', killerIgn: 'Bob' }));
    insertKill(kill({ victimIgn: 'Alice', killerIgn: 'Charlie' }));
    insertKill(kill({ victimIgn: 'Dave', killerIgn: 'Alice' }));
    const i = fakeInteraction('stats', { player: 'Alice' });
    await handleKillfeed(i);
    const arg = i.reply.mock.calls[0][0];
    expect(arg.flags).toBe(64);
    const desc = arg.embeds[0].data.description;
    expect(desc).toMatch(/Kills:\*\* 1/);
    expect(desc).toMatch(/Deaths:\*\* 3/);
    expect(desc).toMatch(/Top killers of Alice/);
  });

  it('returns an empty-state embed when the player has no data', async () => {
    const i = fakeInteraction('stats', { player: 'Ghost' });
    await handleKillfeed(i);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/No kills involving/);
  });

  it('rejects an unknown server arg', async () => {
    const i = fakeInteraction('stats', { player: 'Alice', server: 'not-real' });
    await handleKillfeed(i);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/not registered/);
  });
});

// ────────── /killfeed top ──────────

describe('/killfeed top', () => {
  beforeEach(() => {
    insertKill(kill({ victimIgn: 'A', killerIgn: 'B' }));
    insertKill(kill({ victimIgn: 'A', killerIgn: 'B' }));
    insertKill(kill({ victimIgn: 'A', killerIgn: 'C' }));
  });

  it('sorts by kills by default and shows the leaderboard', async () => {
    const i = fakeInteraction('top', {});
    await handleKillfeed(i);
    const desc = i.reply.mock.calls[0][0].embeds[0].data.description;
    expect(desc).toMatch(/Top by kills/);
    expect(desc).toMatch(/B.*2 kills/);
    expect(desc).toMatch(/A.*3 deaths/);
  });

  it('sorts by deaths when by=deaths', async () => {
    const i = fakeInteraction('top', { by: 'deaths' });
    await handleKillfeed(i);
    const desc = i.reply.mock.calls[0][0].embeds[0].data.description;
    expect(desc).toMatch(/Top by deaths/);
    expect(desc).toMatch(/A.*3 deaths/);
  });
});

// ────────── /killfeed recent ──────────

describe('/killfeed recent', () => {
  it('returns the most recent N kills', async () => {
    insertKill(kill({ killedAt: 1000, victimIgn: 'X1' }));
    insertKill(kill({ killedAt: 2000, victimIgn: 'X2' }));
    insertKill(kill({ killedAt: 3000, victimIgn: 'X3' }));
    const i = fakeInteraction('recent', { limit: '5' });
    await handleKillfeed(i);
    const desc = i.reply.mock.calls[0][0].embeds[0].data.description;
    expect(desc).toMatch(/X3/);
    expect(desc).toMatch(/X1/);
  });

  it('filters by player when provided', async () => {
    insertKill(kill({ victimIgn: 'Alice', killerIgn: 'Bob' }));
    insertKill(kill({ victimIgn: 'Charlie', killerIgn: 'Dave' }));
    insertKill(kill({ victimIgn: 'Eve', killerIgn: 'Alice' }));
    const i = fakeInteraction('recent', { player: 'Alice' });
    await handleKillfeed(i);
    const desc = i.reply.mock.calls[0][0].embeds[0].data.description;
    expect(desc).toMatch(/Alice/);
    expect(desc).not.toMatch(/Charlie/);
  });

  it('returns empty-state when no rows', async () => {
    const i = fakeInteraction('recent', {});
    await handleKillfeed(i);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/No kills/);
  });
});

// ────────── /killfeed matchup ──────────

describe('/killfeed matchup', () => {
  it('shows head-to-head counts', async () => {
    insertKill(kill({ victimIgn: 'A', killerIgn: 'B' }));
    insertKill(kill({ victimIgn: 'A', killerIgn: 'B' }));
    insertKill(kill({ victimIgn: 'B', killerIgn: 'A' }));
    const i = fakeInteraction('matchup', { player_a: 'A', player_b: 'B' });
    await handleKillfeed(i);
    const desc = i.reply.mock.calls[0][0].embeds[0].data.description;
    expect(desc).toMatch(/A.*killed.*B/);
    expect(desc).toMatch(/2.*time/); // A killed B twice
    expect(desc).toMatch(/B.*killed.*A/);
    expect(desc).toMatch(/1.*time/); // B killed A once
  });

  it('rejects a == b', async () => {
    const i = fakeInteraction('matchup', { player_a: 'A', player_b: 'A' });
    await handleKillfeed(i);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/must differ/);
  });

  it('returns empty-state when no encounters', async () => {
    const i = fakeInteraction('matchup', { player_a: 'A', player_b: 'B' });
    await handleKillfeed(i);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/No encounters/);
  });
});

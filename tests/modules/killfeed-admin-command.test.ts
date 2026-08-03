/**
 * Tests for the /killfeed-admin command flow.
 *
 * Authz is mocked at the `requireAuthz` level: the integration
 * (interaction.member / listRolesByKind) is too heavy to wire per test.
 */
import { describe, it, beforeEach, expect, vi } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { handleKillfeedAdmin } from '~/modules/killfeed/admin-command.js';
import { getOptin } from '~/modules/killfeed/repository.js';

const requireAuthzMock = vi.fn();
vi.mock('~/discord/authz.js', () => ({
  requireAuthz: (...args: unknown[]) => requireAuthzMock(...args),
}));

const ensureKillfeedLayoutMock = vi.fn();
vi.mock('~/discord/auto-config.js', () => ({
  ensureKillfeedLayout: (...args: unknown[]) => ensureKillfeedLayoutMock(...args),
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

const TEST_DB = '/tmp/rb-killfeed-admin-cmd-test.sqlite';
const GUILD = '666666666666666666';
const SERVER = 'main';

function seed(): void {
  const db = getDatabase();
  db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
  db.prepare(
    'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(SERVER, GUILD, 'Main Server Server', '127.0.0.1', 28000, 'pw');
}

function fakeInteraction(sub: string, opts: Record<string, string | null> = {}, member: any = { id: 'admin-1' }): any {
  return {
    guildId: GUILD,
    guild: {
      id: GUILD,
      // Minimal stub for /killfeed-admin enable path which passes the
      // guild through to ensureKillfeedLayout. Tests that need the real
      // layout patching (i.e. need a channels row) mock
      // `ensureKillfeedLayout` directly.
      channels: { create: vi.fn() },
    },
    member,
    user: { id: 'admin-1', tag: 'admin#1' },
    options: {
      getSubcommand: vi.fn().mockReturnValue(sub),
      getString: (n: string) => (n in opts ? opts[n] : null),
    },
    reply: vi.fn().mockResolvedValue(undefined),
  };
}

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  seed();
  requireAuthzMock.mockReset();
  requireAuthzMock.mockResolvedValue(true);
  ensureKillfeedLayoutMock.mockReset();
  // Default: layout is already in place (no patch needed).
  ensureKillfeedLayoutMock.mockResolvedValue({
    channelId: 'kf-channel',
    webhookUrl: 'https://example/killfeed',
  });
});

// ────────── authz ──────────

describe('/killfeed-admin authz', () => {
  it('rejects non-admin users with no reply (requireAuthz handled it)', async () => {
    requireAuthzMock.mockResolvedValue(false);
    const i = fakeInteraction('enable', { server: SERVER });
    await handleKillfeedAdmin(i);
    expect(i.reply).not.toHaveBeenCalled();
  });

  it('proceeds for admin users', async () => {
    const i = fakeInteraction('enable', { server: SERVER });
    await handleKillfeedAdmin(i);
    expect(i.reply).toHaveBeenCalledTimes(1);
  });
});

// ────────── enable ──────────

describe('/killfeed-admin enable', () => {
  it('creates an optin row with pvp=1, pve_*=0', async () => {
    const i = fakeInteraction('enable', { server: SERVER });
    await handleKillfeedAdmin(i);
    const o = getOptin(GUILD, SERVER);
    expect(o?.enabled).toBe(true);
    expect(o?.pvp).toBe(true);
    expect(o?.pveNpc).toBe(false);
  });

  it('rejects an unknown server', async () => {
    const i = fakeInteraction('enable', { server: 'not-real' });
    await handleKillfeedAdmin(i);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/not registered/);
  });

  it('calls ensureKillfeedLayout before upserting the optin', async () => {
    ensureKillfeedLayoutMock.mockClear();
    const i = fakeInteraction('enable', { server: SERVER });
    await handleKillfeedAdmin(i);
    expect(ensureKillfeedLayoutMock).toHaveBeenCalledTimes(1);
    expect(getOptin(GUILD, SERVER)).toBeTruthy();
  });

  it('bails out without upsert when ensureKillfeedLayout returns null (no channels row)', async () => {
    ensureKillfeedLayoutMock.mockResolvedValueOnce(null);
    const i = fakeInteraction('enable', { server: SERVER });
    await handleKillfeedAdmin(i);
    const desc = i.reply.mock.calls[0][0].embeds[0].data.description;
    expect(desc).toMatch(/server add/i);
    expect(getOptin(GUILD, SERVER)).toBeNull();
  });
});

// ────────── disable ──────────

describe('/killfeed-admin disable', () => {
  it('removes the optin row', async () => {
    requireAuthzMock.mockResolvedValue(true);
    const enableI = fakeInteraction('enable', { server: SERVER });
    await handleKillfeedAdmin(enableI);
    const i = fakeInteraction('disable', { server: SERVER });
    await handleKillfeedAdmin(i);
    expect(getOptin(GUILD, SERVER)).toBeNull();
  });

  it('informs when the server was not enabled', async () => {
    const i = fakeInteraction('disable', { server: SERVER });
    await handleKillfeedAdmin(i);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/not enabled/);
  });
});

// ────────── status ──────────

describe('/killfeed-admin status', () => {
  it('lists every enabled server with its flags', async () => {
    const e = fakeInteraction('enable', { server: SERVER });
    await handleKillfeedAdmin(e);
    const i = fakeInteraction('status', {});
    await handleKillfeedAdmin(i);
    const desc = i.reply.mock.calls[0][0].embeds[0].data.description;
    expect(desc).toMatch(/main/);
    expect(desc).toMatch(/pvp=1/);
  });

  it('shows empty-state when no servers enabled', async () => {
    const i = fakeInteraction('status', {});
    await handleKillfeedAdmin(i);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/No servers/);
  });
});

// ────────── config ──────────

describe('/killfeed-admin config', () => {
  beforeEach(async () => {
    const e = fakeInteraction('enable', { server: SERVER });
    await handleKillfeedAdmin(e);
  });

  it('flips the provided flags and keeps the rest', async () => {
    const i = fakeInteraction('config', { server: SERVER, pve_npc: '1', pve_natural: '1' });
    await handleKillfeedAdmin(i);
    const o = getOptin(GUILD, SERVER);
    expect(o?.pveNpc).toBe(true);
    expect(o?.pveNatural).toBe(true);
    expect(o?.pvp).toBe(true); // unchanged
    expect(o?.pveEntity).toBe(false); // unchanged
  });

  it('errors when the server is not enabled first', async () => {
    const db = getDatabase();
    db.prepare('DELETE FROM killfeed_optin WHERE guild_id=? AND server_id=?').run(GUILD, SERVER);
    const i = fakeInteraction('config', { server: SERVER, pvp: '0' });
    await handleKillfeedAdmin(i);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/not enabled/);
  });
});

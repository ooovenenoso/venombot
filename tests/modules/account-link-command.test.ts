/**
 * Tests for the /link subcommand flow.
 *
 * Strategy: stub out the Discord.js side (`showModal`, `reply`) and
 * the RCE bridge (no real socket). Drive the slash command handler
 * with a fake `ChatInputCommandInteraction` whose `getString` /
 * `getSubcommand` return canned values, then assert:
 *   - the row in `linked_accounts` matches the expected (server, user, ign)
 *   - the appropriate side effect happened (modal/buttons/error embed)
 *
 * The modal-submit and button-confirm flows are covered by the
 * sibling `account-link-flows.test.ts` file.
 */
import { describe, it, beforeEach, expect, vi } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { upsertLinkedAccount } from '~/modules/account-link/repository.js';
import { handleLink } from '~/modules/account-link/command.js';

vi.mock('~/rce/bridge.js', () => ({
  rce: {
    sendCommand: vi.fn().mockResolvedValue('ok'),
    getManager: vi.fn().mockReturnValue({ getServers: () => [] }),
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

vi.mock('~/discord/audit.js', () => ({
  postAudit: vi.fn().mockResolvedValue(undefined),
}));

const TEST_DB = '/tmp/rb-link-cmd-test.sqlite';
const GUILD = '999999999999999999';
const SERVER = 'main';
const USER_ID = 'u-alice';
const USER_TAG = 'alice#1';

function seed(): void {
  const db = getDatabase();
  db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
  db.prepare(
    'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(SERVER, GUILD, 'Main Server Server', '127.0.0.1', 28000, 'pw');
}

/**
 * Build a minimal ChatInputCommandInteraction stub. The handler only
 * reads: guildId, user.id, user.tag, options.getSubcommand, options.getString,
 * and calls reply/showModal.
 */
function fakeInteraction(
  sub: 'create' | 'edit' | 'unlink' | 'status',
  opts: { server?: string; platform?: string } = {},
): any {
  const showModal = vi.fn().mockResolvedValue(undefined);
  const reply = vi.fn().mockResolvedValue(undefined);
  const update = vi.fn().mockResolvedValue(undefined);
  return {
    guildId: GUILD,
    user: { id: USER_ID, tag: USER_TAG },
    options: {
      getSubcommand: vi.fn().mockReturnValue(sub),
      getString: (name: string, _required?: boolean) => {
        if (name === 'server') return opts.server ?? null;
        if (name === 'platform') return opts.platform ?? null;
        return null;
      },
    },
    showModal,
    reply,
    update,
  };
}

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  seed();
});

// ───────── /link create ─────────

describe('/link create', () => {
  it('opens a modal with the server in the title and prefilled customId', async () => {
    const i = fakeInteraction('create', { server: SERVER, platform: 'ps' });
    await handleLink(i);

    expect(i.showModal).toHaveBeenCalledTimes(1);
    const modal = i.showModal.mock.calls[0][0];
    expect(modal.data.title).toContain('Main Server');
    expect(modal.data.custom_id).toContain(SERVER);
    expect(modal.data.custom_id).toContain(USER_ID);
    // No DB row yet — modal is just a form, not a commit.
    expect(
      getDatabase()
        .prepare('SELECT * FROM linked_accounts WHERE guild_id=?')
        .all(GUILD),
    ).toHaveLength(0);
  });

  it('errors with a hint to /link edit when the user already has a link on that server', async () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER,
      discordId: USER_ID,
      discordTag: USER_TAG,
      ingameName: 'OldName',
      platform: 'ps',
    });
    const i = fakeInteraction('create', { server: SERVER, platform: 'ps' });
    await handleLink(i);

    expect(i.showModal).not.toHaveBeenCalled();
    expect(i.reply).toHaveBeenCalledTimes(1);
    const arg = i.reply.mock.calls[0][0];
    // ephemeral + error embed
    expect(arg.flags).toBe(64); // MessageFlags.Ephemeral
    expect(arg.embeds[0].data.description).toMatch(/already have a link/);
    expect(arg.embeds[0].data.description).toMatch(/\/link edit/);
  });

  it('rejects an unknown server', async () => {
    const i = fakeInteraction('create', { server: 'not-registered', platform: 'ps' });
    await handleLink(i);

    expect(i.showModal).not.toHaveBeenCalled();
    expect(i.reply).toHaveBeenCalledTimes(1);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(
      /not registered/,
    );
  });
});

// ───────── /link edit ─────────

describe('/link edit', () => {
  it('opens a modal pre-filled with the current ign', async () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER,
      discordId: USER_ID,
      discordTag: USER_TAG,
      ingameName: 'CurrentName',
      platform: 'ps',
    });
    const i = fakeInteraction('edit', { server: SERVER });
    await handleLink(i);

    expect(i.showModal).toHaveBeenCalledTimes(1);
    const modal = i.showModal.mock.calls[0][0];
    expect(modal.data.title).toContain('Edit');
    // TextInput value carries the current ign so the user sees what they have.
    const textInput = modal.components[0].components[0];
    expect(textInput.data.value).toBe('CurrentName');
  });

  it('errors when the user has no link on that server', async () => {
    const i = fakeInteraction('edit', { server: SERVER });
    await handleLink(i);

    expect(i.showModal).not.toHaveBeenCalled();
    expect(i.reply).toHaveBeenCalledTimes(1);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/no link/);
  });
});

// ───────── /link unlink ─────────

describe('/link unlink', () => {
  it('renders confirm + cancel buttons when the user has a link', async () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER,
      discordId: USER_ID,
      discordTag: USER_TAG,
      ingameName: 'MyName',
      platform: 'ps',
    });
    const i = fakeInteraction('unlink', { server: SERVER });
    await handleLink(i);

    expect(i.showModal).not.toHaveBeenCalled();
    expect(i.reply).toHaveBeenCalledTimes(1);
    const arg = i.reply.mock.calls[0][0];
    expect(arg.flags).toBe(64); // ephemeral
    expect(arg.components).toHaveLength(1); // one ActionRow
    const buttons = arg.components[0].components;
    expect(buttons).toHaveLength(2);
    expect(buttons[0].data.style).toBe(4); // Danger
    expect(buttons[1].data.style).toBe(2); // Secondary
    expect(buttons[0].data.label).toMatch(/MyName/);
  });

  it('errors when the user has no link on that server', async () => {
    const i = fakeInteraction('unlink', { server: SERVER });
    await handleLink(i);

    expect(i.showModal).not.toHaveBeenCalled();
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/no linked/);
  });
});

// ───────── /link status ─────────

describe('/link status', () => {
  it('shows an empty-state message when the user has no links at all', async () => {
    const i = fakeInteraction('status');
    await handleLink(i);

    expect(i.reply).toHaveBeenCalledTimes(1);
    const desc = i.reply.mock.calls[0][0].embeds[0].data.description;
    expect(desc).toMatch(/no linked accounts/);
  });

  it('shows the single link when given a server with one', async () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER,
      discordId: USER_ID,
      discordTag: USER_TAG,
      ingameName: 'MyName',
      platform: 'xbox',
    });
    const i = fakeInteraction('status', { server: SERVER });
    await handleLink(i);

    const desc = i.reply.mock.calls[0][0].embeds[0].data.description;
    expect(desc).toMatch(/MyName/);
    expect(desc).toMatch(/XBOX/);
  });

  it('lists every server when called with no server arg', async () => {
    const db = getDatabase();
    db.prepare(
      'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('second', GUILD, 'Second', '127.0.0.1', 28001, 'pw');
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER,
      discordId: USER_ID,
      discordTag: USER_TAG,
      ingameName: 'A',
      platform: 'ps',
    });
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: 'second',
      discordId: USER_ID,
      discordTag: USER_TAG,
      ingameName: 'B',
      platform: 'xbox',
    });
    const i = fakeInteraction('status');
    await handleLink(i);

    const desc = i.reply.mock.calls[0][0].embeds[0].data.description;
    expect(desc).toMatch(/2.*linked account/);
    expect(desc).toMatch(/main/);
    expect(desc).toMatch(/second/);
  });
});

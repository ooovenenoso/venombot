/**
 * Tests for the modal-submit and button flows on /link.
 *
 * Covers:
 *   - create modal: empty ign / taken ign / valid ign (commits + audit)
 *   - create modal: customId forged for another user is rejected
 *   - edit modal: no-op (same ign) / valid new ign (commits + audit)
 *   - edit modal: link gone mid-flow returns a clear error
 *   - unlink confirm button: link exists → delete + audit + reply update
 *   - unlink confirm button: link gone → error embed (no destructive action)
 *   - unlink cancel button: dismisses embed with no DB change
 */
import { describe, it, beforeEach, expect, vi } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { upsertLinkedAccount, getLinkedAccount } from '~/modules/account-link/repository.js';
import { handleLinkSubmit } from '~/modules/account-link/form.js';
import {
  handleLinkConfirmUnlink,
  handleLinkCancelUnlink,
} from '~/modules/account-link/buttons.js';
import { postAudit } from '~/discord/audit.js';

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

const TEST_DB = '/tmp/rb-link-flow-test.sqlite';
const GUILD = '888888888888888888';
const SERVER = 'main';
const USER_ID = 'u-alice';
const USER_TAG = 'alice#1';
const OTHER_USER_ID = 'u-bob';

function seed(): void {
  const db = getDatabase();
  db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
  db.prepare(
    'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(SERVER, GUILD, 'Main Server Server', '127.0.0.1', 28000, 'pw');
}

function makeCustomId(kind: 'create' | 'edit', userId = USER_ID, platform = 'ps'): string {
  return `link-ign-${kind}:${GUILD}:${SERVER}:${platform}:${userId}`;
}

function fakeModalSubmit(customId: string, ingameName: string): any {
  return {
    customId,
    user: { id: USER_ID, tag: USER_TAG },
    fields: {
      getTextInputValue: vi.fn().mockReturnValue(ingameName),
    },
    reply: vi.fn().mockResolvedValue(undefined),
  };
}

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  seed();
  vi.mocked(postAudit).mockClear();
});

// ───────── create modal ─────────

describe('create modal submit', () => {
  it('commits the link and records audit on valid ign', async () => {
    const i = fakeModalSubmit(makeCustomId('create'), 'Alice');
    await handleLinkSubmit(i);

    expect(getLinkedAccount(GUILD, SERVER, USER_ID)?.ingameName).toBe('Alice');
    expect(i.reply).toHaveBeenCalledTimes(1);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/Linked/);
    expect(postAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'account.link.create' }),
    );
  });

  it('rejects an ign already linked to a different user', async () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER,
      discordId: OTHER_USER_ID,
      discordTag: 'bob#2',
      ingameName: 'Bob',
      platform: 'ps',
    });
    const i = fakeModalSubmit(makeCustomId('create'), 'Bob');
    await handleLinkSubmit(i);

    // No overwrite happened.
    expect(getLinkedAccount(GUILD, SERVER, USER_ID)).toBeUndefined();
    expect(getLinkedAccount(GUILD, SERVER, OTHER_USER_ID)?.ingameName).toBe('Bob');
    const desc = i.reply.mock.calls[0][0].embeds[0].data.description;
    expect(desc).toMatch(/already linked/);
    expect(desc).toMatch(/bob#2/);
  });

  it('rejects an empty ingame name', async () => {
    const i = fakeModalSubmit(makeCustomId('create'), '   ');
    await handleLinkSubmit(i);
    expect(getLinkedAccount(GUILD, SERVER, USER_ID)).toBeUndefined();
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/required/);
  });

  it('rejects a customId forged for another user', async () => {
    const i = fakeModalSubmit(makeCustomId('create', OTHER_USER_ID), 'Alice');
    await handleLinkSubmit(i);
    expect(getLinkedAccount(GUILD, SERVER, USER_ID)).toBeUndefined();
    expect(getLinkedAccount(GUILD, SERVER, OTHER_USER_ID)).toBeUndefined();
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/not for you/);
  });
});

// ───────── edit modal ─────────

describe('edit modal submit', () => {
  it('updates the link when the new ign differs', async () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER,
      discordId: USER_ID,
      discordTag: USER_TAG,
      ingameName: 'OldName',
      platform: 'ps',
    });
    const i = fakeModalSubmit(makeCustomId('edit'), 'NewName');
    await handleLinkSubmit(i);

    expect(getLinkedAccount(GUILD, SERVER, USER_ID)?.ingameName).toBe('NewName');
    expect(postAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'account.link.edit' }),
    );
  });

  it('is a no-op when the new ign matches the current one', async () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER,
      discordId: USER_ID,
      discordTag: USER_TAG,
      ingameName: 'Same',
      platform: 'ps',
    });
    const i = fakeModalSubmit(makeCustomId('edit'), 'Same');
    await handleLinkSubmit(i);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/No change/);
    // No audit fired for a no-op.
    expect(postAudit).not.toHaveBeenCalled();
  });

  it('errors when the link disappeared between /link edit and submit', async () => {
    // No prior link: the edit modal will not even open in production, but
    // the form must still handle the case defensively.
    const i = fakeModalSubmit(makeCustomId('edit'), 'Whatever');
    await handleLinkSubmit(i);
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/no longer exists/);
  });
});

// ───────── unlink button ─────────

describe('unlink confirm button', () => {
  it('removes the row and updates the message', async () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER,
      discordId: USER_ID,
      discordTag: USER_TAG,
      ingameName: 'Alice',
      platform: 'ps',
    });
    const i = {
      customId: `link-unlink-confirm:${GUILD}:${SERVER}:${USER_ID}`,
      user: { id: USER_ID, tag: USER_TAG },
      isButton: vi.fn().mockReturnValue(true),
      reply: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
    } as any;
    await handleLinkConfirmUnlink(i);

    expect(getLinkedAccount(GUILD, SERVER, USER_ID)).toBeUndefined();
    expect(i.update).toHaveBeenCalledTimes(1);
    expect(i.update.mock.calls[0][0].components).toEqual([]);
    expect(i.update.mock.calls[0][0].embeds[0].data.description).toMatch(/Unlinked/);
    expect(postAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'account.link.unlink' }),
    );
  });

  it('errors with no destructive action when the link is already gone', async () => {
    const i = {
      customId: `link-unlink-confirm:${GUILD}:${SERVER}:${USER_ID}`,
      user: { id: USER_ID, tag: USER_TAG },
      isButton: vi.fn().mockReturnValue(true),
      reply: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
    } as any;
    await handleLinkConfirmUnlink(i);

    expect(i.update).toHaveBeenCalledTimes(1);
    expect(i.update.mock.calls[0][0].embeds[0].data.description).toMatch(/no longer exists/);
    expect(postAudit).not.toHaveBeenCalled();
  });

  it('rejects when the button was clicked by a different user', async () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER,
      discordId: USER_ID,
      discordTag: USER_TAG,
      ingameName: 'Alice',
      platform: 'ps',
    });
    const i = {
      customId: `link-unlink-confirm:${GUILD}:${SERVER}:${USER_ID}`,
      user: { id: OTHER_USER_ID, tag: 'bob#2' },
      isButton: vi.fn().mockReturnValue(true),
      reply: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
    } as any;
    await handleLinkConfirmUnlink(i);

    // Row untouched.
    expect(getLinkedAccount(GUILD, SERVER, USER_ID)?.ingameName).toBe('Alice');
    expect(i.reply.mock.calls[0][0].embeds[0].data.description).toMatch(/not for you/);
  });
});

describe('unlink cancel button', () => {
  it('dismisses the embed with no DB change', async () => {
    upsertLinkedAccount({
      guildId: GUILD,
      serverId: SERVER,
      discordId: USER_ID,
      discordTag: USER_TAG,
      ingameName: 'Alice',
      platform: 'ps',
    });
    const i = {
      customId: `link-unlink-cancel:${USER_ID}`,
      user: { id: USER_ID, tag: USER_TAG },
      isButton: vi.fn().mockReturnValue(true),
      update: vi.fn().mockResolvedValue(undefined),
    } as any;
    await handleLinkCancelUnlink(i);

    expect(i.update).toHaveBeenCalledTimes(1);
    expect(i.update.mock.calls[0][0].components).toEqual([]);
    // Row still there.
    expect(getLinkedAccount(GUILD, SERVER, USER_ID)?.ingameName).toBe('Alice');
  });
});

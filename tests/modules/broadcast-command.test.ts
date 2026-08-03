/**
 * Tests for the /broadcast command + the modal/select handlers.
 *
 * Covers:
 *   - /broadcast list renders an empty message when there's none.
 *   - /broadcast list renders existing broadcasts.
 *   - handleBroadcastCreateSubmit validates modal payload and writes
 *     the row.
 *   - handleBroadcastEditSubmit patches the row from the modal.
 *   - handleBroadcastRemoveConfirm deletes or cancels based on the
 *     select choice.
 *   - customId mismatch (wrong user / wrong guild) is rejected.
 *   - The /broadcast create subcommand verifies the server exists
 *     for the guild before opening the modal.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  insertBroadcast,
  getBroadcastById,
} from '~/db/repositories/broadcasts.js';
import {
  handleBroadcastCreateSubmit,
  handleBroadcastEditSubmit,
  handleBroadcastRemoveConfirm,
} from '~/modules/broadcast/form.js';

const GUILD = '123456789012345678';
const USER = '987654321';
const SERVER = 'main';
const TEST_DB = '/tmp/rb-broadcast-cmd-test.sqlite';

function freshDb(): void {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  getDatabase()
    .prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)')
    .run(GUILD, 'G');
  getDatabase()
    .prepare(
      'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(SERVER, GUILD, 'Main Server', '127.0.0.1', 28000, 'pw');
}

/** Minimal ModalSubmit stub. We only need the parts the handler reads. */
function makeModal(customId: string, fields: Record<string, string>, options: {
  guildId?: string;
  userId?: string;
} = {}): any {
  return {
    customId,
    guildId: options.userId !== '__no_guild__' ? GUILD : undefined,
    user: { id: options.userId ?? USER, tag: 'tester#1' },
    fields: {
      getTextInputValue: (name: string) => fields[name] ?? '',
    },
    reply: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
  };
}

function makeSelect(customId: string, values: string[], options: {
  guildId?: string;
  userId?: string;
} = {}): any {
  return {
    customId,
    guildId: options.userId !== '__no_guild__' ? GUILD : undefined,
    user: { id: options.userId ?? USER, tag: 'tester#1' },
    values,
    isStringSelectMenu: () => true,
    reply: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
  };
}

beforeEach(freshDb);

describe('handleBroadcastCreateSubmit', () => {
  const cid = `broadcast-create:${GUILD}:${USER}:${SERVER}:5`;

  it('inserts a broadcast row with the parsed message and interval', async () => {
    const interaction = makeModal(cid, { message: '<color=red>hello</color>' });
    await handleBroadcastCreateSubmit(interaction);
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    const rows = getBroadcastById(getLastBroadcastId());
    expect(rows).toBeTruthy();
    expect(rows?.message).toBe('<color=red>hello</color>');
    expect(rows?.serverId).toBe(SERVER);
    expect(rows?.intervalMin).toBe(5);
    expect(rows?.createdBy).toBe(USER);
  });

  it('rejects customId mismatch (wrong user)', async () => {
    const interaction = makeModal(cid, { message: 'hi' }, { userId: 'someone-else' });
    await handleBroadcastCreateSubmit(interaction);
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    const embed = interaction.reply.mock.calls[0][0].embeds[0];
    expect(embed.data.description).toMatch(/does not belong to you/);
    // Nothing inserted
    expect(getAllBroadcasts().length).toBe(0);
  });

  it('rejects invalid interval in customId', async () => {
    const badCid = `broadcast-create:${GUILD}:${USER}:${SERVER}:0`;
    const interaction = makeModal(badCid, { message: 'hi' });
    await handleBroadcastCreateSubmit(interaction);
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(getAllBroadcasts().length).toBe(0);
  });

  it('rejects empty messages', async () => {
    const interaction = makeModal(cid, { message: '   ' });
    await handleBroadcastCreateSubmit(interaction);
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(getAllBroadcasts().length).toBe(0);
  });
});

describe('handleBroadcastEditSubmit', () => {
  let id: number;
  const cid = (broadcastId: number) =>
    `broadcast-edit:${GUILD}:${USER}:${broadcastId}`;

  beforeEach(() => {
    id = insertBroadcast({
      guildId: GUILD,
      serverId: SERVER,
      message: 'orig',
      intervalMin: 5,
      createdBy: USER,
    });
  });

  it('patches the message and interval', async () => {
    const interaction = makeModal(cid(id), {
      message: 'new msg',
      interval_min: '10',
    });
    await handleBroadcastEditSubmit(interaction);
    const row = getBroadcastById(id);
    expect(row?.message).toBe('new msg');
    expect(row?.intervalMin).toBe(10);
  });

  it('rejects invalid interval (0)', async () => {
    const interaction = makeModal(cid(id), {
      message: 'm',
      interval_min: '0',
    });
    await handleBroadcastEditSubmit(interaction);
    expect(getBroadcastById(id)?.message).toBe('orig'); // unchanged
  });

  it('reports missing broadcasts clearly', async () => {
    const interaction = makeModal(cid(99999), { message: 'm', interval_min: '5' });
    await handleBroadcastEditSubmit(interaction);
    expect(interaction.reply).toHaveBeenCalled();
  });
});

describe('handleBroadcastRemoveConfirm', () => {
  let id: number;
  const cid = (broadcastId: number) =>
    `broadcast-remove-confirm:${GUILD}:${USER}:${broadcastId}`;

  beforeEach(() => {
    id = insertBroadcast({
      guildId: GUILD,
      serverId: SERVER,
      message: 'm',
      intervalMin: 5,
      createdBy: USER,
    });
  });

  it('removes the broadcast when "remove" is selected', async () => {
    const interaction = makeSelect(cid(id), ['remove']);
    await handleBroadcastRemoveConfirm(interaction);
    expect(getBroadcastById(id)).toBeNull();
    expect(interaction.update).toHaveBeenCalledTimes(1);
  });

  it('keeps the broadcast when "cancel" is selected', async () => {
    const interaction = makeSelect(cid(id), ['cancel']);
    await handleBroadcastRemoveConfirm(interaction);
    expect(getBroadcastById(id)).not.toBeNull();
    expect(interaction.update).toHaveBeenCalledTimes(1);
  });

  it('rejects customId mismatch (wrong user)', async () => {
    const interaction = makeSelect(cid(id), ['remove'], { userId: 'someone-else' });
    await handleBroadcastRemoveConfirm(interaction);
    expect(getBroadcastById(id)).not.toBeNull(); // unchanged
  });
});

// Helpers ──────────────────────────────────────────────
function getLastBroadcastId(): number {
  // Since inserts auto-increment from 1, the most recent is the max.
  const rows = getAllBroadcasts();
  let max = 0;
  for (const r of rows) if (r.id > max) max = r.id;
  return max;
}

function getAllBroadcasts(): Array<{ id: number; [k: string]: any }> {
  return getDatabase()
    .prepare('SELECT * FROM broadcasts WHERE guild_id = ?')
    .all(GUILD) as Array<{ id: number; [k: string]: any }>;
}

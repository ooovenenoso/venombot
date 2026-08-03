/**
 * Tests for the /timer command + modal/select handlers.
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
  insertScheduledCommand,
  getScheduledCommandById,
} from '~/db/repositories/scheduled-commands.js';
import {
  handleTimerCreateSubmit,
  handleTimerEditSubmit,
  handleTimerRemoveConfirm,
} from '~/modules/scheduled-commands/form.js';

const GUILD = '123456789012345678';
const USER = '987654321';
const SERVER = 'main';
const TEST_DB = '/tmp/rb-timer-cmd-test.sqlite';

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

function makeModal(customId: string, fields: Record<string, string>, options: {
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

describe('handleTimerCreateSubmit', () => {
  const cid = `timer-create:${GUILD}:${USER}:${SERVER}:5`;

  it('inserts a row with the parsed command and interval', async () => {
    const interaction = makeModal(cid, { command_text: 'say hello' });
    await handleTimerCreateSubmit(interaction);
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    const id = getLastTimerId();
    const row = getScheduledCommandById(id);
    expect(row?.commandText).toBe('say hello');
    expect(row?.serverId).toBe(SERVER);
    expect(row?.intervalMin).toBe(5);
  });

  it('rejects customId mismatch (wrong user)', async () => {
    const interaction = makeModal(cid, { command_text: 'say x' }, { userId: 'someone-else' });
    await handleTimerCreateSubmit(interaction);
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect(allTimers().length).toBe(0);
  });

  it('rejects invalid interval in customId', async () => {
    const badCid = `timer-create:${GUILD}:${USER}:${SERVER}:0`;
    const interaction = makeModal(badCid, { command_text: 'say x' });
    await handleTimerCreateSubmit(interaction);
    expect(allTimers().length).toBe(0);
  });

  it('rejects empty commands', async () => {
    const interaction = makeModal(cid, { command_text: '   ' });
    await handleTimerCreateSubmit(interaction);
    expect(allTimers().length).toBe(0);
  });

  it('rejects commands longer than COMMAND_TEXT_MAX', async () => {
    const longText = 'a'.repeat(1001);
    const interaction = makeModal(cid, { command_text: longText });
    await handleTimerCreateSubmit(interaction);
    expect(allTimers().length).toBe(0);
    expect(
      (interaction.reply.mock.calls[0][0].embeds[0].data.description as string).match(
        /too long/i,
      ),
    ).toBeTruthy();
  });
});

describe('handleTimerEditSubmit', () => {
  let id: number;
  const cid = (timerId: number) =>
    `timer-edit:${GUILD}:${USER}:${timerId}`;

  beforeEach(() => {
    id = insertScheduledCommand({
      guildId: GUILD,
      serverId: SERVER,
      commandText: 'orig',
      intervalMin: 5,
      createdBy: USER,
    });
  });

  it('patches the command text and interval', async () => {
    const interaction = makeModal(cid(id), {
      command_text: 'say updated',
      interval_min: '10',
    });
    await handleTimerEditSubmit(interaction);
    const row = getScheduledCommandById(id);
    expect(row?.commandText).toBe('say updated');
    expect(row?.intervalMin).toBe(10);
  });

  it('rejects invalid interval (0)', async () => {
    const interaction = makeModal(cid(id), {
      command_text: 'say x',
      interval_min: '0',
    });
    await handleTimerEditSubmit(interaction);
    expect(getScheduledCommandById(id)?.commandText).toBe('orig');
  });

  it('reports missing timers clearly', async () => {
    const interaction = makeModal(cid(99999), { command_text: 'say x', interval_min: '5' });
    await handleTimerEditSubmit(interaction);
    expect(interaction.reply).toHaveBeenCalled();
  });
});

describe('handleTimerRemoveConfirm', () => {
  let id: number;
  const cid = (timerId: number) =>
    `timer-remove-confirm:${GUILD}:${USER}:${timerId}`;

  beforeEach(() => {
    id = insertScheduledCommand({
      guildId: GUILD,
      serverId: SERVER,
      commandText: 'say x',
      intervalMin: 5,
      createdBy: USER,
    });
  });

  it('removes the timer when "remove" is selected', async () => {
    const interaction = makeSelect(cid(id), ['remove']);
    await handleTimerRemoveConfirm(interaction);
    expect(getScheduledCommandById(id)).toBeNull();
    expect(interaction.update).toHaveBeenCalledTimes(1);
  });

  it('keeps the timer when "cancel" is selected', async () => {
    const interaction = makeSelect(cid(id), ['cancel']);
    await handleTimerRemoveConfirm(interaction);
    expect(getScheduledCommandById(id)).not.toBeNull();
    expect(interaction.update).toHaveBeenCalledTimes(1);
  });

  it('rejects customId mismatch (wrong user)', async () => {
    const interaction = makeSelect(cid(id), ['remove'], { userId: 'someone-else' });
    await handleTimerRemoveConfirm(interaction);
    expect(getScheduledCommandById(id)).not.toBeNull();
  });
});

function getLastTimerId(): number {
  const rows = allTimers();
  let max = 0;
  for (const r of rows) if (r.id > max) max = r.id;
  return max;
}

function allTimers(): Array<{ id: number; [k: string]: any }> {
  return getDatabase()
    .prepare('SELECT * FROM scheduled_commands WHERE guild_id = ?')
    .all(GUILD) as Array<{ id: number; [k: string]: any }>;
}

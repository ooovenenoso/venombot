/**
 * Unit tests for the shared server autocomplete handler used by every
 * command that exposes a `server` string option (send / control / link /
 * killfeed / killfeed-admin / server). Confirms the choice shape and that
 * the identifier shows up as the leading part of the choice name so users
 * can pick servers by typing their id.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { handleServerAutocomplete } from '~/discord/autocomplete-server.js';

const TEST_DB = '/tmp/rb-autocomplete-server.test.sqlite';
const GUILD = 'g-1';
const S1 = 'main';
const S2 = 'pvp-arena';
const S3 = 'russia-map';

function makeInteraction(focused: string) {
  const respond = vi.fn().mockResolvedValue(undefined);
  return {
    guildId: GUILD,
    commandName: 'killfeed',
    options: {
      getFocused: () => focused,
      getSubcommand: () => 'top',
    },
    respond,
  } as any;
}

function seed(): void {
  const db = getDatabase();
  db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
  db.prepare(
    'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(S1, GUILD, 'Main Server', '1.2.3.4', 28000, 'pw');
  db.prepare(
    'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(S2, GUILD, 'PVP Arena', '5.6.7.8', 28000, 'pw');
  db.prepare(
    'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(S3, GUILD, 'Russia', '9.9.9.9', 28000, 'pw');
}

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  initDatabase(TEST_DB);
  runMigrations(getDatabase());
  seed();
});

afterEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
});

describe('handleServerAutocomplete', () => {
  it('returns every server in the guild when the user has typed nothing', async () => {
    const i = makeInteraction('');
    await handleServerAutocomplete(i);
    const choices = i.respond.mock.calls[0][0];
    expect(choices).toHaveLength(3);
    for (const c of choices) {
      expect(c.value).toMatch(/^(main|pvp-arena|russia-map)$/);
      expect(c.name).toContain(c.value);
    }
  });

  it('puts the identifier FIRST in the choice name (so it shows on preview)', async () => {
    const i = makeInteraction('');
    await handleServerAutocomplete(i);
    const choices = i.respond.mock.calls[0][0] as Array<{ name: string; value: string }>;
    for (const c of choices) {
      // Choice name must start with the identifier so the user sees it
      // as soon as Discord previews the suggestion.
      expect(c.name.startsWith(c.value)).toBe(true);
    }
  });

  it('filters by id substring (case-insensitive)', async () => {
    const i = makeInteraction('PVP');
    await handleServerAutocomplete(i);
    const choices = i.respond.mock.calls[0][0] as Array<{ name: string; value: string }>;
    expect(choices).toHaveLength(1);
    expect(choices[0].value).toBe('pvp-arena');
  });

  it('filters by label substring', async () => {
    const i = makeInteraction('rus');
    await handleServerAutocomplete(i);
    const choices = i.respond.mock.calls[0][0] as Array<{ name: string; value: string }>;
    expect(choices).toHaveLength(1);
    expect(choices[0].value).toBe('russia-map');
  });

  it('caps results at 25 (Discord limit)', async () => {
    const db = getDatabase();
    for (let n = 0; n < 30; n++) {
      db.prepare(
        'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(
        `srv-${String(n).padStart(2, '0')}`,
        GUILD,
        `Server ${n}`,
        '1.1.1.1',
        28000,
        'pw',
      );
    }
    const i = makeInteraction('');
    await handleServerAutocomplete(i);
    const choices = i.respond.mock.calls[0][0];
    expect(choices.length).toBe(25);
  });
});
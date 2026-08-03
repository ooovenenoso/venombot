import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { upsertServer } from '~/db/repositories/servers.js';
import { agentSupportAutocomplete } from '~/modules/agent-support/command.js';

const TEST_DB = '/tmp/rb-agentsupport-autocomplete-test.sqlite';

function seedTenant(guildId: string, displayName: string): void {
  const db = new Database(TEST_DB);
  db.prepare(`INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES(?, ?)`).run(guildId, displayName);
  db.close();
}

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
});

afterEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
});

function fakeInteraction(guildId: string, focusedName: string, value: string) {
  return {
    guildId,
    options: {
      getFocused: (_?: boolean) => ({ name: focusedName, value }),
      getFocusedTrue: () => ({ name: focusedName, value }),
      getString: (_n: string) => null,
    },
    respond: vi.fn().mockResolvedValue(undefined),
  } as any;
}

describe('agentSupportAutocomplete · server option', () => {
  it('returns all guild servers when no filter is typed', async () => {
    seedTenant('g1', 'Test Guild');
    upsertServer('g1', { id: 'main', label: 'Main Server', host: '1.2.3.4', port: 29415, password: 'x' });
    upsertServer('g1', { id: 'arena1', label: 'Arena 1v1', host: '1.2.3.5', port: 29416, password: 'x' });
    const i = fakeInteraction('g1', 'server', '');
    await agentSupportAutocomplete(i);
    const choices = (i.respond as any).mock.calls[0][0] as Array<{ name: string; value: string }>;
    expect(choices.length).toBe(2);
    const labels = choices.map((c) => c.name);
    expect(labels.some((l) => l.includes('Main Server'))).toBe(true);
    expect(labels.some((l) => l.includes('Arena'))).toBe(true);
  });

  it('filters case-insensitively against id and label', async () => {
    seedTenant('g1', 'Test Guild');
    upsertServer('g1', { id: 'main', label: 'Main Server', host: '1.2.3.4', port: 29415, password: 'x' });
    upsertServer('g1', { id: 'arena1', label: 'Arena 1v1', host: '1.2.3.5', port: 29416, password: 'x' });
    const i = fakeInteraction('g1', 'server', 'MAIN');
    await agentSupportAutocomplete(i);
    const choices = (i.respond as any).mock.calls[0][0] as Array<{ name: string; value: string }>;
    expect(choices.length).toBe(1);
    expect(choices[0].value).toBe('main');
  });

  it('returns an empty list for a guild with no servers', async () => {
    const i = fakeInteraction('g1', 'server', '');
    await agentSupportAutocomplete(i);
    const choices = (i.respond as any).mock.calls[0][0] as Array<{ name: string; value: string }>;
    expect(choices).toEqual([]);
  });

  it('returns an empty list for an unknown focused field', async () => {
    const i = fakeInteraction('g1', 'unknown', '');
    await agentSupportAutocomplete(i);
    const choices = (i.respond as any).mock.calls[0][0] as Array<unknown>;
    expect(choices).toEqual([]);
  });
});
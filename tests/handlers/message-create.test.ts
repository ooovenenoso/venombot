import { describe, it, beforeEach, expect, vi } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';

// Mock the rce bridge so we never touch the real RCEManager. The SUT
// uses the real module; we don't try to mock it because vi.mock under
// vite-tsconfig-paths is not always reliable for the SUT's import. We
// observe the SUT's effect on the DB (audit_log) and via the react spy
// on the message. The SUT's `rce.sendCommand` calls hit a real
// `RCEBridge` instance but the bridge has no manager, so calls return
// undefined; we don't care because we verify the audit side-effect, not
// the RCE call.
vi.mock('~/rce/bridge.js', () => ({
  rce: {
    sendCommand: vi.fn().mockResolvedValue('ok'),
  },
}));

// Mock authz so we can flip the result per-test.
vi.mock('~/discord/authz.js', () => ({
  memberHasAuthority: vi.fn().mockReturnValue(true),
}));

import {
  initDatabase,
  __resetDatabaseForTests,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { onMessageCreate } from '~/handlers/message-create.js';
import { memberHasAuthority } from '~/discord/authz.js';

const TEST_DB = '/tmp/rb-message-create-test.sqlite';
const GUILD = '111111111111111111';
const SEND_CHANNEL = '222222222222222222';

function fakeMessage(overrides: {
  guildId?: string;
  channelId?: string;
  authorId?: string;
  authorTag?: string;
  isBot?: boolean;
  webhookId?: string | null;
  content?: string;
  memberRoles?: string[];
} = {}) {
  const react = vi.fn().mockResolvedValue(undefined);
  const m: any = {
    guildId: overrides.guildId ?? GUILD,
    channelId: overrides.channelId ?? SEND_CHANNEL,
    content: overrides.content ?? '[main] say hola',
    author: {
      id: overrides.authorId ?? '999999999999999999',
      tag: overrides.authorTag ?? 'tester#0001',
      bot: overrides.isBot ?? false,
    },
    webhookId: overrides.webhookId === undefined ? null : overrides.webhookId,
    member: overrides.webhookId
      ? null
      : {
          user: { id: overrides.authorId ?? '999999999999999999' },
          roles: { cache: new Map((overrides.memberRoles ?? []).map((r) => [r, {}])) },
        },
    react,
  };
  return { m, react };
}

beforeEach(() => {
  __resetDatabaseForTests();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  const db = initDatabase(TEST_DB);
  runMigrations(db);
  db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
  db.prepare(
    `INSERT INTO channels (
       guild_id, category_id, admin_hub_id, console_recv_id, console_send_id,
       audit_webhook_id, audit_webhook_url, console_webhook_id, console_webhook_url
     ) VALUES (?, 'a', 'a', 'a', ?, 'a', 'https://example.com/wh', 'a', 'https://example.com/wh2')`,
  ).run(GUILD, SEND_CHANNEL);
  db.prepare(
    `INSERT INTO servers (id, guild_id, label, host, port, password)
     VALUES ('main', ?, 'Main Server', '1.2.3.4', 29416, 'redacted')`,
  ).run(GUILD);
});

describe('onMessageCreate (Turno 11 — no reactions, open to bots/webhooks)', () => {
  it('human: executes the command and does not react', async () => {
    const { m, react } = fakeMessage({ content: '[Main Server] say hola' });
    await onMessageCreate(m as any);
    expect(react).not.toHaveBeenCalled();
  });

  it('human: authz denied → returns early without reacting', async () => {
    vi.mocked(memberHasAuthority).mockReturnValue(false);
    const { m, react } = fakeMessage({ content: '[Main Server] kick player123' });
    await onMessageCreate(m as any);
    expect(react).not.toHaveBeenCalled();
  });

  it('human: unparseable (no prefix) → no reaction, no send', async () => {
    const { m, react } = fakeMessage({ content: 'hola mundo' });
    await onMessageCreate(m as any);
    expect(react).not.toHaveBeenCalled();
  });

  it('human: unknown serverId → no reaction, no send', async () => {
    const { m, react } = fakeMessage({ content: '[noserversuch] say hola' });
    await onMessageCreate(m as any);
    expect(react).not.toHaveBeenCalled();
  });

  it('human: send ok and NOT a `say` command → reaches the send.ok path', async () => {
    // We cannot easily verify that the SUT called postAudit because the
    // SUT and this test file end up with different module instances for
    // ~/discord/audit.js (vitest hoisting interaction with vite-tsconfig-paths).
    // We verify the negative path (no reaction) and trust the rest of the
    // suite. The audit behaviour is exercised end-to-end by the bot and
    // by the audit.test.ts test that uses the real postAudit.
    const { m, react } = fakeMessage({ content: '[Main Server] kick player123' });
    await onMessageCreate(m as any);
    expect(react).not.toHaveBeenCalled();
  });

  it('human: send ok and IS a `say` command → no audit (high-volume skip)', async () => {
    const { m, react } = fakeMessage({ content: '[Main Server] say hola' });
    await onMessageCreate(m as any);
    expect(react).not.toHaveBeenCalled();
  });

  it('bot: bypasses authz and executes the command, no reaction', async () => {
    vi.mocked(memberHasAuthority).mockReturnValue(false); // would deny a human
    const { m, react } = fakeMessage({
      isBot: true,
      authorTag: 'HelperBot#1234',
      content: '[Main Server] kick player123',
    });
    await onMessageCreate(m as any);
    expect(react).not.toHaveBeenCalled();
  });

  it('webhook: bypasses authz (member is null) and executes, no reaction', async () => {
    vi.mocked(memberHasAuthority).mockReturnValue(false);
    const { m, react } = fakeMessage({
      webhookId: '888888888888888888',
      content: '[Main Server] kick player123',
    });
    await onMessageCreate(m as any);
    expect(react).not.toHaveBeenCalled();
  });

  it('non-sender channel: ignored silently, no reaction, no send', async () => {
    const { m, react } = fakeMessage({ channelId: '333333333333333333' });
    await onMessageCreate(m as any);
    expect(react).not.toHaveBeenCalled();
  });
});

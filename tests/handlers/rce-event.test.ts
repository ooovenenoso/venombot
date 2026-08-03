/**
 * Tests for the rce-event bridge that forwards game-server events to
 * the Discord #console-receiver webhook.
 *
 * Earlier versions of this file tested a `[rbkf]` anti-echo filter for
 * the killfeed listener's `say` output. That filter was removed when
 * the listener dropped the prefix marker (the gameserver's rendered
 * JSON envelope is now forwarded to #console-receiver as audit
 * evidence, not filtered out). The current tests pin the remaining
 * behaviour: a normal chat Message still flows through to the webhook.
 */
import { describe, it, beforeEach, expect, vi } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { VenomSecretBox } from '~/saas/crypto.js';
import { __resetWebhookSecretBoxForTests, __setWebhookSecretBoxForTests, migrateLegacyWebhookUrls } from '~/saas/webhook-secret-store.js';

// ────────── mocks ──────────

const sendCommandMock = vi.fn().mockResolvedValue('ok');

type Handler = (payload: any) => Promise<void> | void;
const handlerRegistry: Record<string, Handler> = {};

vi.mock('~/rce/bridge.js', () => ({
  rce: {
    sendCommand: (...args: unknown[]) => sendCommandMock(...args),
    on: (event: string, handler: Handler) => {
      handlerRegistry[event] = handler;
    },
  },
}));

const { webhookSendMock, webhookDestroyMock } = vi.hoisted(() => ({
  webhookSendMock: vi.fn().mockResolvedValue(undefined),
  webhookDestroyMock: vi.fn(),
}));

vi.mock('~/discord/webhook.js', () => ({
  sendDiscordWebhook: (_url: string, payload: unknown) => webhookSendMock(payload),
}));

vi.mock('~/db/repositories/servers.js', async () => {
  const actual = await vi.importActual<typeof import('~/db/repositories/servers.js')>(
    '~/db/repositories/servers.js',
  );
  return {
    ...actual,
    isServerMuted: vi.fn().mockReturnValue(false),
  };
});

// ────────── fixture ──────────

const GUILD = '777777777777777777';
const SERVER = 'main';

function seed(): void {
  const db = initDatabase('/tmp/rb-rce-event-test.sqlite');
  runMigrations(db);
  db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
  db.prepare(
    'INSERT INTO servers (id, guild_id, label, host, port, password) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(SERVER, GUILD, 'Main Server Server', '127.0.0.1', 28000, 'pw');
  db.prepare(
    `INSERT INTO channels
       (guild_id, category_id, admin_hub_id, console_recv_id, console_send_id,
        audit_webhook_id, audit_webhook_url, console_webhook_id, console_webhook_url,
        killfeed_channel_id, killfeed_webhook_id, killfeed_webhook_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    GUILD, 'cat', 'admin', 'recv', 'send',
    'audit-id', 'https://example/audit',
    'console-id', 'https://example/console',
    'kf-channel', 'kf-hook', 'https://example/killfeed',
  );
  __resetWebhookSecretBoxForTests();
  const webhookBox = new VenomSecretBox(Buffer.alloc(32, 0x5a));
  __setWebhookSecretBoxForTests(webhookBox, 1);
  migrateLegacyWebhookUrls(webhookBox, 1);
}

beforeEach(() => {
  for (const k of Object.keys(handlerRegistry)) delete handlerRegistry[k];
  if (existsSync('/tmp/rb-rce-event-test.sqlite')) {
    unlinkSync('/tmp/rb-rce-event-test.sqlite');
  }
  closeDatabase();
  seed();
  webhookSendMock.mockClear();
  webhookDestroyMock.mockClear();
  sendCommandMock.mockClear();

  // Importing wireRceEventBridge here so the mock above is in place
  // when the bridge registers its handlers.
  return import('~/handlers/rce-event.js').then((m) => m.wireRceEventBridge());
});

// ────────── tests ──────────

describe('rce-event bridge — chat Message flow', () => {
  it('posts a normal chat Message to console-receiver', async () => {
    const handler = handlerRegistry['message'];
    expect(handler).toBeTruthy();
    await handler({
      server: { identifier: `${GUILD}:${SERVER}` },
      message: 'Bob: hey everyone',
    });
    expect(webhookSendMock).toHaveBeenCalledTimes(1);
    const arg = webhookSendMock.mock.calls[0][0];
    expect(arg.content).toBe(`[${SERVER}] Bob: hey everyone`);
    expect(arg.username).toBe(`${SERVER} message`);
  });

  it('forwards the gameserver JSON envelope for chat (Channel/UserId/...) as audit evidence', async () => {
    // The gameserver wraps chat output in a JSON envelope when it logs
    // it to its own console. rce.js delivers that envelope as the
    // `message` field of a Message event. We forward it as-is so
    // #console-receiver shows evidence that the bot's `say` command
    // ran end-to-end.
    const handler = handlerRegistry['message'];
    await handler({
      server: { identifier: `${GUILD}:${SERVER}` },
      message:
        '{"Channel":0,"Message":"\\"⚔ Alice down Bob\\"","UserId":0,"Username":"SERVER","Color":"#eee","Time":1783619886}',
    });
    expect(webhookSendMock).toHaveBeenCalledTimes(1);
    const arg = webhookSendMock.mock.calls[0][0];
    // The core forwards the entire JSON envelope body — no parsing,
    // no truncation (well, .slice(0,1800) but that won't kick in here).
    expect(arg.content).toContain('Alice down Bob');
    expect(arg.content).toContain('"Username":"SERVER"');
  });

  it('does NOT post a Message that lacks a server identifier', async () => {
    const handler = handlerRegistry['message'];
    await handler({ message: 'orphan chat' });
    expect(webhookSendMock).not.toHaveBeenCalled();
  });
});
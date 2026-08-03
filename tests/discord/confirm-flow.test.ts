import { describe, it, beforeEach, expect, vi } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { listAudit } from '~/db/repositories/audit.js';

// Mock discord.js WebhookClient so postAudit doesn't hit Discord.
vi.mock('discord.js', async () => {
  const actual =
    await vi.importActual<typeof import('discord.js')>('discord.js');
  return {
    ...actual,
    WebhookClient: vi.fn().mockImplementation(() => ({
      send: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn(),
    })),
  };
});

const {
  expectedTokenFor,
  __resetPendingForTests,
  __setPendingForTests,
  __getPendingForTests,
  handleConfirmSubmit,
} = await import('~/discord/confirm-flow.js');

const TEST_DB = '/tmp/rb-confirm-test.sqlite';
const GUILD = '111111111111111111';
const USER = '222222222222222222';

function makeModalSubmit(over: Partial<{
  customId: string;
  tokenValue: string;
  reasonValue: string;
  userId: string;
}> = {}): any {
  return {
    customId: over.customId ?? 'confirm:abc',
    user: { id: over.userId ?? USER, tag: 'tester#0001' },
    fields: {
      getTextInputValue: (name: string) => {
        if (name === 'confirm_token') return over.tokenValue ?? '';
        if (name === 'confirm_reason') return over.reasonValue ?? '';
        return '';
      },
    },
    reply: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
    deferReply: vi.fn().mockResolvedValue(undefined),
  };
}

function makePending(over: Partial<{
  action: 'quit' | 'shutdown' | 'restart';
  serverId: string;
  token: string;
}> = {}) {
  return {
    action: over.action ?? 'quit',
    guildId: GUILD,
    serverId: over.serverId ?? 'main',
    actorId: USER,
    actorTag: 'tester#0001',
    expectedToken: over.token ?? 'QUIT',
    execute: vi.fn().mockResolvedValue(undefined),
  };
}

describe('expectedTokenFor', () => {
  it('QUIT for quit action', () => {
    expect(expectedTokenFor('quit')).toBe('QUIT');
  });
  it('SHUTDOWN 5 by default for shutdown', () => {
    expect(expectedTokenFor('shutdown')).toBe('SHUTDOWN 5');
  });
  it('SHUTDOWN <seconds> when seconds provided', () => {
    expect(expectedTokenFor('shutdown', 30)).toBe('SHUTDOWN 30');
  });
  it('RESTART <seconds> when seconds provided', () => {
    expect(expectedTokenFor('restart', 60)).toBe('RESTART 60');
  });
  it('RESTART 5 by default for restart', () => {
    expect(expectedTokenFor('restart')).toBe('RESTART 5');
  });
});

describe('handleConfirmSubmit', () => {
  beforeEach(() => {
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    closeDatabase();
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G');
    db.prepare(
      `INSERT INTO channels (
         guild_id, category_id, admin_hub_id, console_recv_id, console_send_id,
         audit_webhook_id, audit_webhook_url, console_webhook_id, console_webhook_url
       ) VALUES (?, 'a', 'a', 'a', 'a', 'a', 'https://example.com/wh', 'a', 'https://example.com/wh2')`,
    ).run(GUILD);
    __resetPendingForTests();
  });

  it('rejects malformed customId (no nonce)', async () => {
    const i = makeModalSubmit({ customId: 'confirm' });
    await handleConfirmSubmit(i);
    expect(i.reply).toHaveBeenCalled();
    const arg = i.reply.mock.calls[0][0];
    expect(arg.embeds[0].data.description).toMatch(/Malformed/);
  });

  it('rejects unknown nonce', async () => {
    const i = makeModalSubmit({ customId: 'confirm:nonexistent', tokenValue: 'QUIT' });
    await handleConfirmSubmit(i);
    const arg = i.reply.mock.calls[0][0];
    expect(arg.embeds[0].data.description).toMatch(/expired/);
  });

  it('rejects wrong token, audits cancel, does not execute', async () => {
    const req = makePending({ token: 'QUIT' });
    __setPendingForTests('n1', req);
    const i = makeModalSubmit({ customId: 'confirm:n1', tokenValue: 'quit_typo' });
    await handleConfirmSubmit(i);
    expect(req.execute).not.toHaveBeenCalled();
    expect(i.reply).toHaveBeenCalled();
    const arg = i.reply.mock.calls[0][0];
    expect(arg.embeds[0].data.description).toMatch(/doesn't match|cancelled|NOT executed/);
    // Audit: server.confirm.cancelled should be present.
    const { rows } = listAudit(GUILD, { action: 'server.confirm.cancelled' });
    expect(rows).toHaveLength(1);
    expect(rows[0].details).toMatch(/typed="QUIT_TYPO" expected="QUIT"/);
    // The pending entry is removed.
    expect(__getPendingForTests('n1')).toBeUndefined();
  });

  it('accepts matching token (case-insensitive), executes, audits', async () => {
    const req = makePending({ token: 'QUIT' });
    __setPendingForTests('n2', req);
    const i = makeModalSubmit({ customId: 'confirm:n2', tokenValue: 'quit' });
    await handleConfirmSubmit(i);
    expect(i.deferReply).toHaveBeenCalledWith({ ephemeral: true });
    expect(req.execute).toHaveBeenCalledOnce();
    expect(i.reply).not.toHaveBeenCalled();
    expect(__getPendingForTests('n2')).toBeUndefined();
  });

  it('rejects mismatched user (different actor)', async () => {
    const req = makePending({ token: 'QUIT' });
    __setPendingForTests('n3', req);
    const i = makeModalSubmit({
      customId: 'confirm:n3',
      tokenValue: 'QUIT',
      userId: 'someone-else',
    });
    await handleConfirmSubmit(i);
    expect(req.execute).not.toHaveBeenCalled();
    const arg = i.reply.mock.calls[0][0];
    expect(arg.embeds[0].data.description).toMatch(/different user/);
  });

  it('rejects expired request (TTL elapsed, purged before lookup)', async () => {
    const req = makePending({ token: 'QUIT' });
    __setPendingForTests('n4', req, -1000); // already expired
    const i = makeModalSubmit({ customId: 'confirm:n4', tokenValue: 'QUIT' });
    await handleConfirmSubmit(i);
    // purgeExpired runs first; the request is gone, so the user sees the
    // "expired" error path.
    expect(req.execute).not.toHaveBeenCalled();
    const arg = i.reply.mock.calls[0][0];
    expect(arg.embeds[0].data.description).toMatch(/expired/);
  });

  it('records reason in audit on cancel', async () => {
    const req = makePending({ token: 'QUIT' });
    __setPendingForTests('n5', req);
    const i = makeModalSubmit({
      customId: 'confirm:n5',
      tokenValue: 'WRONG',
      reasonValue: 'I changed my mind',
    });
    await handleConfirmSubmit(i);
    const { rows } = listAudit(GUILD, { action: 'server.confirm.cancelled' });
    expect(rows[0].details).toMatch(/I changed my mind/);
  });

  it('shutdown confirmation requires exact SHUTDOWN <seconds> token', async () => {
    const req = makePending({ action: 'shutdown', token: 'SHUTDOWN 30' });
    __setPendingForTests('n6', req);
    // Missing seconds
    const i1 = makeModalSubmit({ customId: 'confirm:n6', tokenValue: 'SHUTDOWN' });
    await handleConfirmSubmit(i1);
    expect(req.execute).not.toHaveBeenCalled();
    // Wrong seconds
    const req2 = makePending({ action: 'shutdown', token: 'SHUTDOWN 30' });
    __setPendingForTests('n7', req2);
    const i2 = makeModalSubmit({ customId: 'confirm:n7', tokenValue: 'SHUTDOWN 60' });
    await handleConfirmSubmit(i2);
    expect(req2.execute).not.toHaveBeenCalled();
    // Right token
    const req3 = makePending({ action: 'shutdown', token: 'SHUTDOWN 30' });
    __setPendingForTests('n8', req3);
    const i3 = makeModalSubmit({ customId: 'confirm:n8', tokenValue: 'shutdown 30' });
    await handleConfirmSubmit(i3);
    expect(req3.execute).toHaveBeenCalledOnce();
  });
});

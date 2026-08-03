import { existsSync, unlinkSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('discord.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('discord.js')>();
  return { ...actual, WebhookClient: class { async send(): Promise<void> {} } };
});
vi.mock('~/saas/webhook-secret-store.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/saas/webhook-secret-store.js')>();
  return {
    ...actual,
    resolveRuntimeWebhookUrl: () => 'https://discord.com/api/webhooks/test/x',
  };
});
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { ensureBridgeLayout } from '~/discord/auto-config.js';
import * as brandingModule from '~/discord/branding.js';
import { __resetEnvForTests } from '~/env.js';
import { VenomSecretBox } from '~/saas/crypto.js';
import { __resetWebhookSecretBoxForTests, __setWebhookSecretBoxForTests, migrateLegacyWebhookUrls } from '~/saas/webhook-secret-store.js';

const DB = '/tmp/venom-layout-repair-test.sqlite';
const GUILD = '999999999999999998';

function seedChannels(): void {
  getDatabase().prepare(
    `INSERT INTO channels(
      guild_id,category_id,admin_hub_id,console_recv_id,console_send_id,
      audit_webhook_id,audit_webhook_url,console_webhook_id,console_webhook_url,
      killfeed_channel_id,killfeed_webhook_id,killfeed_webhook_url
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(GUILD, 'cat-old', 'admin-old', 'recv-old', 'send-old', 'audit-old', 'https://old/audit',
    'console-old', 'https://old/console', 'kill-old', 'killhook-old', 'https://old/kill');
}

function baseGuild(): any {
  return {
    id: GUILD,
    name: 'Beta Guild',
    iconURL: () => null,
    client: { user: { avatar: null, displayAvatarURL: () => null } },
    roles: { everyone: { id: GUILD } },
    members: { me: { id: 'bot', user: { avatar: null, displayAvatarURL: () => null }, permissions: { has: vi.fn().mockReturnValue(true) } } },
  };
}

beforeEach(() => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${DB}${suffix}`)) unlinkSync(`${DB}${suffix}`);
  process.env.DISCORD_TOKEN = 'test-token';
  process.env.HOME_GUILD_ID = GUILD;
  process.env.DB_PATH = DB;
  process.env.BRAND_NAME = 'VenomBot';
  __resetEnvForTests();
  runMigrations(initDatabase(DB));
  getDatabase().prepare('INSERT INTO tenants(guild_id,display_name) VALUES(?,?)').run(GUILD, 'Beta Guild');
  seedChannels();
  __resetWebhookSecretBoxForTests();
  const webhookBox = new VenomSecretBox(Buffer.alloc(32, 0x5a));
  __setWebhookSecretBoxForTests(webhookBox, 1);
  migrateLegacyWebhookUrls(webhookBox, 1);
});

afterEach(() => {
  closeDatabase();
  __resetEnvForTests();
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${DB}${suffix}`)) unlinkSync(`${DB}${suffix}`);
});

describe('VenomBot Discord layout repair', () => {
  it('renames the persisted category and webhooks in place exactly once', async () => {
    const guild = baseGuild();
    const category: any = { id: 'cat-old', name: 'rustbridge' };
    category.setName = vi.fn(async (name: string) => { category.name = name; return category; });
    const channels = [category, ...['admin-old', 'recv-old', 'send-old', 'kill-old'].map((id) => ({ id }))];
    guild.channels = { cache: new Map(channels.map((channel) => [channel.id, channel])), fetch: vi.fn().mockResolvedValue(null), create: vi.fn() };
    const makeWebhook = (id: string, name: string) => {
      const webhook: any = { id, name, avatar: null };
      webhook.edit = vi.fn(async (patch: { name: string; avatar?: string }) => { webhook.name = patch.name; webhook.avatar = patch.avatar ?? null; return webhook; });
      return webhook;
    };
    const hooks = [
      makeWebhook('audit-old', 'rustbridge audit'),
      makeWebhook('console-old', 'rustbridge console'),
      makeWebhook('killhook-old', 'rustbridge killfeed'),
    ];
    guild.fetchWebhooks = vi.fn().mockResolvedValue(new Map(hooks.map((hook) => [hook.id, hook])));

    await ensureBridgeLayout(guild);
    await ensureBridgeLayout(guild);

    expect(category.setName).toHaveBeenCalledTimes(1);
    expect(category.setName).toHaveBeenCalledWith('venombot', 'VenomBot branding migration');
    expect(hooks.map((hook) => hook.name)).toEqual(['VenomBot Audit', 'VenomBot Console', 'VenomBot Killfeed']);
    expect(hooks.every((hook) => hook.edit.mock.calls.length === 1)).toBe(true);
    expect(guild.channels.create).not.toHaveBeenCalled();
    const row = getDatabase().prepare('SELECT category_id,audit_webhook_id,console_webhook_id,killfeed_webhook_id FROM channels WHERE guild_id=?').get(GUILD) as any;
    expect(row).toEqual({ category_id: 'cat-old', audit_webhook_id: 'audit-old', console_webhook_id: 'console-old', killfeed_webhook_id: 'killhook-old' });
  });

  it('repairs the persisted webhook avatar when its name is already current', async () => {
    const guild = baseGuild();
    const channels = [
      { id: 'cat-old' },
      { id: 'admin-old' },
      { id: 'recv-old' },
      { id: 'send-old' },
      { id: 'kill-old' },
    ];
    guild.channels = { cache: new Map(channels.map((channel) => [channel.id, channel])), fetch: vi.fn().mockResolvedValue(null), create: vi.fn() };
    const fakeAvatar = 'data:image/png;base64,AAAA';
    const stub = vi.spyOn(brandingModule, 'resolveWebhookAvatar').mockImplementation(() => fakeAvatar as unknown as string);
    const makeStale = (id: string, name: string) => {
      const webhook: any = { id, name, avatar: null };
      webhook.edit = vi.fn(async (patch: { name: string; avatar?: string }) => { webhook.name = patch.name; webhook.avatar = patch.avatar ?? null; return webhook; });
      return webhook;
    };
    const audit = makeStale('audit-old', 'VenomBot Audit');
    const consoleHook = makeStale('console-old', 'VenomBot Console');
    const kill = makeStale('killhook-old', 'VenomBot Killfeed');
    guild.fetchWebhooks = vi.fn().mockResolvedValue(new Map([[audit.id, audit], [consoleHook.id, consoleHook], [kill.id, kill]]));
    try {
      await ensureBridgeLayout(guild);
      await ensureBridgeLayout(guild);
      expect(audit.edit).toHaveBeenCalledTimes(1);
      expect(consoleHook.edit).toHaveBeenCalledTimes(1);
      expect(kill.edit).toHaveBeenCalledTimes(1);
      expect(audit.edit.mock.calls[0][0].avatar).toBe(fakeAvatar);
      expect(consoleHook.edit.mock.calls[0][0].avatar).toBe(fakeAvatar);
      expect(kill.edit.mock.calls[0][0].avatar).toBe(fakeAvatar);
    } finally {
      stub.mockRestore();
    }
  });

  it('reuses a layout only when every channel and webhook still exists', async () => {
    const guild = baseGuild();
    const ids = ['cat-old', 'admin-old', 'recv-old', 'send-old', 'kill-old'];
    guild.channels = { cache: new Map(ids.map((id) => [id, { id }])), fetch: vi.fn().mockResolvedValue(null), create: vi.fn() };
    guild.fetchWebhooks = vi.fn().mockResolvedValue(new Map([
      ['audit-old', { id: 'audit-old' }], ['console-old', { id: 'console-old' }], ['killhook-old', { id: 'killhook-old' }],
    ]));
    await expect(ensureBridgeLayout(guild)).resolves.toMatchObject({ categoryId: 'cat-old', adminHubId: 'admin-old' });
    expect(guild.channels.create).not.toHaveBeenCalled();
  });

  it('recreates missing Discord resources without deleting surviving webhooks', async () => {
    const guild = baseGuild();
    const deleteHook = vi.fn().mockResolvedValue(undefined);
    guild.fetchWebhooks = vi.fn().mockResolvedValue(new Map([
      ['audit-old', { id: 'audit-old', delete: deleteHook }],
      ['console-old', { id: 'console-old', delete: deleteHook }],
      ['killhook-old', { id: 'killhook-old', delete: deleteHook }],
    ]));
    const created: any[] = [];
    guild.channels = {
      cache: new Map(),
      fetch: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ name, type }: any) => {
        const channel: any = { id: `${name}-new`, name, type };
        channel.createWebhook = vi.fn().mockImplementation(async ({ name: hookName }: any) => ({
          id: `${hookName.replace(/\s+/g, '-')}-id`, token: 'non-secret-test-token',
        }));
        created.push(channel);
        return channel;
      }),
    };
    const repaired = await ensureBridgeLayout(guild);
    expect(repaired.categoryId).toBe('venombot-new');
    expect(guild.channels.create).toHaveBeenCalledTimes(5);
    expect(deleteHook).not.toHaveBeenCalled();
    const row = getDatabase().prepare('SELECT category_id,admin_hub_id FROM channels WHERE guild_id=?').get(GUILD);
    expect(row).toEqual({ category_id: 'venombot-new', admin_hub_id: 'admin-hub-new' });
  });

  it('repairs only a missing admin channel and webhook while preserving every surviving ID', async () => {
    const guild = baseGuild();
    const survivor = (id: string) => ({ id, parentId: 'cat-old', setParent: vi.fn() });
    const cache = new Map<string, any>([
      ['cat-old', { id: 'cat-old' }],
      ['recv-old', survivor('recv-old')],
      ['send-old', survivor('send-old')],
      ['kill-old', survivor('kill-old')],
    ]);
    guild.fetchWebhooks = vi.fn().mockResolvedValue(new Map([
      ['console-old', { id: 'console-old' }], ['killhook-old', { id: 'killhook-old' }],
    ]));
    guild.channels = {
      cache,
      fetch: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ name }: any) => ({
        id: `${name}-new`, parentId: 'cat-old',
        createWebhook: vi.fn().mockResolvedValue({ id: 'audit-new', token: 'non-secret-test-token' }),
      })),
    };
    const repaired = await ensureBridgeLayout(guild);
    expect(repaired).toMatchObject({
      categoryId: 'cat-old', adminHubId: 'admin-hub-new', consoleRecvId: 'recv-old', consoleSendId: 'send-old',
    });
    expect(guild.channels.create).toHaveBeenCalledTimes(1);
    const row = getDatabase().prepare(
      'SELECT category_id,admin_hub_id,console_recv_id,console_send_id,killfeed_channel_id,audit_webhook_id FROM channels WHERE guild_id=?',
    ).get(GUILD);
    expect(row).toEqual({
      category_id: 'cat-old', admin_hub_id: 'admin-hub-new', console_recv_id: 'recv-old',
      console_send_id: 'send-old', killfeed_channel_id: 'kill-old', audit_webhook_id: 'audit-new',
    });
  });
});

/**
 * Tests for the killfeed listener (handlePlayerKill).
 *
 * Strategy: mock the rce bridge, the rce.js getKill, and the DB
 * channels row. Drive `handlePlayerKill` with a fake payload and
 * assert:
 *   - DB always gets a row (regardless of optin)
 *   - RCE `say` is sent only when: optin enabled + filter passes +
 *     server not muted + server live
 *   - Discord receiver webhook is posted on the same conditions
 */
import { describe, it, beforeEach, expect, vi } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { VenomSecretBox } from '~/saas/crypto.js';
import { __resetWebhookSecretBoxForTests, __setWebhookSecretBoxForTests, migrateLegacyWebhookUrls } from '~/saas/webhook-secret-store.js';
import { markWishGreed } from '~/db/repositories/i-wish.js';
import { upsertLinkedAccount } from '~/modules/account-link/repository.js';
import { enableOptin, patchOptin } from '~/modules/killfeed/repository.js';
import type { ModuleContext } from '~/modules/index.js';
import { handlePlayerKill } from '~/modules/killfeed/listener.js';
import {
  __resetSayQueueForTests,
  __setMinGapForTests,
  __waitForDrain,
} from '~/modules/killfeed/say-queue.js';

// ────────── mocks ──────────

const GUILD = '777777777777777777';
const SERVER = 'main';

const sendCommandMock = vi.fn().mockResolvedValue('ok');
const rceLiveMock = vi.fn().mockReturnValue([{ identifier: `${GUILD}:${SERVER}` }]);

vi.mock('~/rce/bridge.js', () => ({
  rce: {
    sendCommand: (...args: unknown[]) => sendCommandMock(...args),
    getManager: () => ({ getServers: rceLiveMock }),
  },
}));

const { webhookSendMock, webhookDestroyMock } = vi.hoisted(() => ({
  webhookSendMock: vi.fn().mockResolvedValue(undefined),
  webhookDestroyMock: vi.fn(),
}));

vi.mock('~/discord/webhook.js', () => ({
  sendDiscordWebhook: (_url: string, payload: unknown) => webhookSendMock(payload),
}));

vi.mock('~/discord/audit.js', () => ({
  postAudit: vi.fn().mockResolvedValue(undefined),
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

function seed(): void {
  const db = getDatabase();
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
    GUILD,
    'cat',
    'admin',
    'recv',
    'send',
    'audit-id',
    'https://example/audit',
    'console-id',
    'https://example/console',
    'kf-channel',
    'kf-hook',
    'https://example/killfeed',
  );
  __resetWebhookSecretBoxForTests();
  const webhookBox = new VenomSecretBox(Buffer.alloc(32, 0x5a));
  __setWebhookSecretBoxForTests(webhookBox, 1);
  migrateLegacyWebhookUrls(webhookBox, 1);
  upsertLinkedAccount({
    guildId: GUILD,
    serverId: SERVER,
    discordId: 'u-alice',
    discordTag: 'alice#1',
    ingameName: 'Alice',
    platform: 'ps',
  });
}

function makeCtx(): ModuleContext {
  return {
    addCommand: vi.fn(),
    addModal: vi.fn(),
    addComponent: vi.fn(),
    addAutocomplete: vi.fn(),
    client: {} as any,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as any,
    rce: { on: vi.fn() },
  };
}

function makePayload(victimIgn: string, killerIgn: string, killerType: string, killerId: string | null = null) {
  return {
    server: { identifier: `${GUILD}:${SERVER}` },
    victim: { id: '1', name: victimIgn, type: victimTypeFor(victimIgn) },
    killer: { id: '2', name: killerIgn, type: killerType as any, player: { id: '2' } },
  } as any;
}

function victimTypeFor(_ign: string): any {
  return 'Player';
}

function victimFor(name: string, type: any = 'Player') {
  return { id: '1', name, type };
}
function killerFor(name: string, type: any, entityId: string | null = null) {
  return { id: '2', name, type, player: type === 'Player' ? { id: '2' } : undefined };
}

beforeEach(() => {
  if (existsSync('/tmp/rb-killfeed-listener-test.sqlite')) {
    unlinkSync('/tmp/rb-killfeed-listener-test.sqlite');
  }
  closeDatabase();
  runMigrations(initDatabase('/tmp/rb-killfeed-listener-test.sqlite'));
  seed();
  sendCommandMock.mockClear();
  webhookSendMock.mockClear();
  webhookDestroyMock.mockClear();
  // Each test gets a fresh rate-limit state and a tiny gap so the
  // queue can drain inside the vitest timeout (real production is
  // 3500ms; tests use 0 to make them deterministic).
  __resetSayQueueForTests();
  __setMinGapForTests(0);
  rceLiveMock.mockReturnValue([{ identifier: `${GUILD}:${SERVER}` }]);
});

// ────────── tests ──────────

describe('killfeed listener', () => {
  it('always inserts a row, even when optin is missing', async () => {
    const ctx = makeCtx();
    await handlePlayerKill(ctx, makePayload('Alice', 'Bob', 'Player'));
    const row = getDatabase()
      .prepare('SELECT * FROM killfeed WHERE victim_ign=? AND killer_ign=?')
      .get('Alice', 'Bob') as any;
    expect(row).toBeTruthy();
    expect(row.victim_type).toBe('Player');
    expect(row.killer_type).toBe('Player');
    expect(sendCommandMock).not.toHaveBeenCalled();
    expect(webhookSendMock).not.toHaveBeenCalled();
  });

  it('forwards RCE say when pvp optin is on', async () => {
    enableOptin(GUILD, SERVER);
    const ctx = makeCtx();
    await handlePlayerKill(ctx, makePayload('Alice', 'Bob', 'Player'));
    await __waitForDrain(SERVER);
    expect(sendCommandMock).toHaveBeenCalledTimes(1);
    const [g, s, cmd] = sendCommandMock.mock.calls[0];
    expect(g).toBe(GUILD);
    expect(s).toBe(SERVER);
    // Body must be sent without any prefix so the gameserver's rendered
    // echo (the JSON envelope forwarded to #console-receiver) shows
    // the actual chat text.
    expect(cmd).toBe(
      'say <color=#FF4444><b>⚔ Alice</b></color> <color=#AAAAAA><b>(0.0)</b></color> <color=#FFFFFF><b>down</b></color> <color=#4A9EFF><b>Bob</b></color> <color=#AAAAAA><b>(1.0)</b></color>',
    );
  });

  it('forwards Discord receiver line with discord tag when linked', async () => {
    enableOptin(GUILD, SERVER);
    const ctx = makeCtx();
    await handlePlayerKill(ctx, makePayload('Alice', 'Bob', 'Player'));
    expect(webhookSendMock).toHaveBeenCalledTimes(1);
    const arg = webhookSendMock.mock.calls[0][0];
    expect(arg.username).toBe(`${SERVER} killfeed`);
    expect(arg.embeds).toBeDefined();
    expect(arg.embeds).toHaveLength(1);
    const [embed] = arg.embeds;
    expect(embed.title).toBe('☠ Main Server Server · Kill');
    expect(embed.color).toBe(0xff4444); // PvP red
    expect(embed.fields).toHaveLength(3);
    expect(embed.fields[0]).toEqual({
      name: '⚔ Killer',
      value: 'Bob\nK/D: 1.0',
      inline: true,
    });
    expect(embed.fields[1]).toEqual({
      name: '💀 Victim',
      value: 'Alice\n<@u-alice>\nK/D: 0.0',
      inline: true,
    });
    expect(embed.fields[2]).toEqual({
      name: '📜 Action',
      value: 'killed by',
      inline: true,
    });
    expect(embed.footer.text).toBe(`Server: ${SERVER}`);
  });

  it('does NOT forward when server is offline (live list is empty)', async () => {
    enableOptin(GUILD, SERVER);
    rceLiveMock.mockReturnValue([]); // server offline
    const ctx = makeCtx();
    await handlePlayerKill(ctx, makePayload('Alice', 'Bob', 'Player'));
    expect(sendCommandMock).not.toHaveBeenCalled();
    // Discord receiver still posts even if RCE is down (the line is
    // useful for the audit log regardless).
    expect(webhookSendMock).toHaveBeenCalledTimes(1);
    // And the row is still there.
    const row = getDatabase()
      .prepare('SELECT * FROM killfeed WHERE victim_ign=?')
      .get('Alice') as any;
    expect(row).toBeTruthy();
  });

  it('skips forward when filter does not match (pvp off, pve_npc off)', async () => {
    enableOptin(GUILD, SERVER);
    patchOptin(GUILD, SERVER, { pvp: false });
    const ctx = makeCtx();
    await handlePlayerKill(ctx, {
      server: { identifier: `${GUILD}:${SERVER}` },
      victim: victimFor('Alice'),
      killer: killerFor('Bob', 'Player'),
    } as any);
    expect(sendCommandMock).not.toHaveBeenCalled();
    expect(webhookSendMock).not.toHaveBeenCalled();
    // But DB still has the row.
    const row = getDatabase()
      .prepare('SELECT * FROM killfeed WHERE victim_ign=?')
      .get('Alice') as any;
    expect(row).toBeTruthy();
  });

  it('forwards natural-death line when pve_natural is on', async () => {
    enableOptin(GUILD, SERVER);
    patchOptin(GUILD, SERVER, { pvp: false, pveNatural: true });
    const ctx = makeCtx();
    await handlePlayerKill(ctx, {
      server: { identifier: `${GUILD}:${SERVER}` },
      victim: victimFor('Alice'),
      killer: { id: '0', name: 'thirst', type: 'Natural' },
    } as any);
    await __waitForDrain(SERVER);
    const [, , cmd] = sendCommandMock.mock.calls[0];
    expect(cmd).toBe(
      'say <color=#FF4444><b>💀 Alice</b></color> <color=#AAAAAA><b>(0.0)</b></color> <color=#FFFFFF><b>eliminated by</b></color> <color=#4A9EFF><b>thirst</b></color>',
    );
    const { embeds } = webhookSendMock.mock.calls[0][0];
    // Killer = "thirst" (Natural). Victim = Alice. The embed must
    // surface Alice in the Victim field with the "succumbed to" verb.
    expect(embeds[0].fields[0].value).toBe('thirst');
    expect(embeds[0].fields[1].value).toBe('Alice\n<@u-alice>\nK/D: 0.0');
    expect(embeds[0].fields[2].value).toBe('succumbed to');
    expect(embeds[0].color).toBe(0x7f8c8d); // Natural gray
  });

  it('overrides an Explosion death after I Wish injure with the greed fate once', async () => {
    enableOptin(GUILD, SERVER);patchOptin(GUILD, SERVER,{pvp:false,pveNatural:true});markWishGreed(GUILD,SERVER,'Alice',42,300);
    const payload={server:{identifier:`${GUILD}:${SERVER}`},victim:victimFor('Alice'),killer:{id:'0',name:'Explosion',type:'Natural'}} as any;
    await handlePlayerKill(makeCtx(),payload);await __waitForDrain(SERVER);
    expect(sendCommandMock.mock.calls[0][2]).toContain('was consumed by their greed');
    expect(sendCommandMock.mock.calls[0][2]).not.toContain('Explosion');
    const first=webhookSendMock.mock.calls[0][0].embeds[0];expect(first.title).toBe('☠ Main Server Server · Greed');expect(first.fields[0].value).toBe('Greed');expect(first.fields[2].value).toBe('was consumed by their greed');
    sendCommandMock.mockClear();webhookSendMock.mockClear();__resetSayQueueForTests();__setMinGapForTests(0);
    await handlePlayerKill(makeCtx(),payload);await __waitForDrain(SERVER);
    expect(sendCommandMock.mock.calls[0][2]).toContain('Explosion');
  });

  it('forwards when a Player kills an Npc (e.g. bear, scientist)', async () => {
    enableOptin(GUILD, SERVER);
    patchOptin(GUILD, SERVER, { pveNpc: true });
    const ctx = makeCtx();
    await handlePlayerKill(ctx, {
      server: { identifier: `${GUILD}:${SERVER}` },
      victim: { id: 'bear', name: 'bear', type: 'Npc' },
      killer: { id: '1', name: 'Alice', type: 'Player', player: { id: '1' } },
    } as any);
    await __waitForDrain(SERVER);
    // Player kills Npc → use the pve_npc optin flag → say + webhook.
    expect(sendCommandMock).toHaveBeenCalledTimes(1);
    expect(webhookSendMock).toHaveBeenCalledTimes(1);
  });

  it('skips forward when Npc dies but killer is not a Player (Npc-vs-Npc)', async () => {
    enableOptin(GUILD, SERVER);
    patchOptin(GUILD, SERVER, { pveNpc: true });
    const ctx = makeCtx();
    await handlePlayerKill(ctx, {
      server: { identifier: `${GUILD}:${SERVER}` },
      victim: { id: '0', name: 'bear', type: 'Npc' },
      killer: { id: '1', name: 'bear', type: 'Npc' },
    } as any);
    // Npc kills Npc is noise — filter out.
    expect(sendCommandMock).not.toHaveBeenCalled();
    expect(webhookSendMock).not.toHaveBeenCalled();
  });

  it('forwards when a Player kills a scientist (numeric id → Npc)', async () => {
    enableOptin(GUILD, SERVER);
    patchOptin(GUILD, SERVER, { pveNpc: true });
    const ctx = makeCtx();
    await handlePlayerKill(ctx, {
      server: { identifier: `${GUILD}:${SERVER}` },
      victim: { id: '4646912', name: '4646912', type: 'Npc' },
      killer: { id: '1', name: 'SamplePlayer', type: 'Player', player: { id: '1' } },
    } as any);
    await __waitForDrain(SERVER);
    expect(sendCommandMock).toHaveBeenCalledTimes(1);
    // The say must contain the resolved "Scientist" name, not the raw id.
    const [, , cmd] = sendCommandMock.mock.calls[0];
    expect(cmd).toContain('Scientist');
    expect(cmd).not.toContain('4646912');
  });

  it('silently drops payloads without a server identifier', async () => {
    const ctx = makeCtx();
    await handlePlayerKill(ctx, { server: {}, victim: { name: 'A' }, killer: { name: 'B' } } as any);
    // Nothing in DB either — we early-return before insert.
    const rows = getDatabase()
      .prepare('SELECT * FROM killfeed WHERE guild_id=?')
      .all(GUILD) as any[];
    expect(rows).toHaveLength(0);
  });

  it('posts the kill to killfeed_webhook_url, not to console-receiver', async () => {
    enableOptin(GUILD, SERVER);
    const ctx = makeCtx();
    await handlePlayerKill(ctx, makePayload('Alice', 'Bob', 'Player'));
    const arg = webhookSendMock.mock.calls[0][0];
    // Alice is linked → her discord tag appears in the Victim field
    // of the embed.
    const victimField = arg.embeds[0].fields.find(
      (f: { name: string }) => f.name === '💀 Victim',
    );
    expect(victimField.value).toBe('Alice\n<@u-alice>\nK/D: 0.0');
    expect(arg.username).toBe(`${SERVER} killfeed`);
  });

  it('skips the Discord forward (but still persists) when killfeed_webhook_url is NULL', async () => {
    enableOptin(GUILD, SERVER);
    // Simulate a guild that bootstrapped before the killfeed layout was
    // patched in — the row exists but the new columns are NULL.
    getDatabase()
      .prepare('UPDATE channels SET killfeed_webhook_url=NULL WHERE guild_id=?')
      .run(GUILD);
    webhookSendMock.mockClear();
    const ctx = makeCtx();
    await handlePlayerKill(ctx, makePayload('Alice', 'Bob', 'Player'));
    expect(webhookSendMock).not.toHaveBeenCalled();
    // But the row was still inserted (DB persists always).
    const rows = getDatabase()
      .prepare('SELECT * FROM killfeed WHERE guild_id=?')
      .all(GUILD) as any[];
    expect(rows).toHaveLength(1);
  });

  it('forwards an Npc kill with the dark-orange Rich Text body', async () => {
    enableOptin(GUILD, SERVER);
    patchOptin(GUILD, SERVER, { pvp: false, pveNpc: true });
    const ctx = makeCtx();
    await handlePlayerKill(ctx, {
      server: { identifier: `${GUILD}:${SERVER}` },
      victim: { id: '1', name: 'SamplePlayer', type: 'Player' },
      killer: { id: '0', name: 'boar', type: 'Npc' },
    } as any);
    await __waitForDrain(SERVER);
    const [, , cmd] = sendCommandMock.mock.calls[0];
    expect(cmd).toBe(
      'say <color=#FF4444><b>☠ SamplePlayer</b></color> <color=#AAAAAA><b>(0.0)</b></color> <color=#FFFFFF><b>downed by</b></color> <color=#4A9EFF><b>boar</b></color>',
    );
    // Embed color matches the Npc orange (0xFF8C00).
    const arg = webhookSendMock.mock.calls[0][0];
    expect(arg.embeds[0].color).toBe(0xff8c00);
    expect(arg.embeds[0].fields[2].value).toBe('slain by a');
  });

  it('escapes internal quotes in the Rich Text body before the say command', async () => {
    enableOptin(GUILD, SERVER);
    const ctx = makeCtx();
    await handlePlayerKill(ctx, {
      server: { identifier: `${GUILD}:${SERVER}` },
      victim: { id: '1', name: 'Bob "Bobby"', type: 'Player' },
      killer: { id: '2', name: 'Alice', type: 'Player', player: { id: '2' } },
    } as any);
    await __waitForDrain(SERVER);
    const [, , cmd] = sendCommandMock.mock.calls[0];
    // Internal " in the IGN must be backslash-escaped so rce.js's
    // argument parser doesn't get confused.
    expect(cmd).toContain('Bob \\"Bobby\\"');
  });
});

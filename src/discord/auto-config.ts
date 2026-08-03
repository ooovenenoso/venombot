import {
  Guild,
  WebhookClient,
  ChannelType,
  PermissionFlagsBits,
  TextChannel,
} from 'discord.js';
import { getDatabase } from '../db/connection.js';
import { getLogger } from '../logger.js';
import { resolveWebhookAvatar } from './branding.js';
import { infoEmbed } from './embed-helpers.js';
import { setKillfeedLayout, getChannelsRow } from '../db/repositories/channels.js';
import { BRAND } from '../brand.js';
import {
  ENCRYPTED_WEBHOOK_MARKER,
  persistRuntimeWebhookUrl,
  resolveRuntimeWebhookUrl,
} from '../saas/webhook-secret-store.js';

const CATEGORY_NAME = BRAND.categoryName;
const CH_ADMIN = 'admin-hub';
const CH_RECV = 'console-receiver';
const CH_SEND = 'console-sender';
const CH_KILLFEED = 'killfeed';

export type BridgeLayout = {
  categoryId: string;
  adminHubId: string;
  consoleRecvId: string;
  consoleSendId: string;
  auditWebhookUrl: string;
  consoleWebhookUrl: string;
};

function webhookAvatarSource(kind: 'admin' | 'console' | 'killfeed', guild: Guild | null) {
  return guild ? resolveWebhookAvatar(kind, guild) ?? undefined : undefined;
}

async function migratePersistedDiscordBrand(
  guild: Guild,
  existing: any,
  channels: any[],
  webhooks: any,
): Promise<void> {
  const category = channels[0];
  if (category && category.name !== BRAND.categoryName && typeof category.setName === 'function') {
    await category.setName(BRAND.categoryName, 'VenomBot branding migration');
  }
  const specs: ReadonlyArray<readonly [string, 'audit' | 'console' | 'killfeed']> = [
    [existing.audit_webhook_id, 'audit'],
    [existing.console_webhook_id, 'console'],
    [existing.killfeed_webhook_id, 'killfeed'],
  ];
  for (const [id, kind] of specs) {
    const webhook = id ? webhooks?.get?.(id) : null;
    if (!webhook || typeof webhook.edit !== 'function') continue;
    const targetName = BRAND.webhookNames[kind];
    const needsRename = webhook.name !== targetName;
    const expectedAvatar = webhookAvatarSource(kind === 'audit' ? 'admin' : kind, guild) ?? null;
    const currentAvatar = (webhook as any).avatar ?? null;
    const needsAvatarRefresh = expectedAvatar != null
      && expectedAvatar !== currentAvatar
      && !expectedAvatar.startsWith('http');
    if (!needsRename && !needsAvatarRefresh) continue;
    await webhook.edit({
      name: targetName,
      avatar: expectedAvatar ?? undefined,
      reason: 'VenomBot branding migration',
    });
  }
}

export async function ensureBridgeLayout(guild: Guild): Promise<BridgeLayout> {
  const log = getLogger();
  const db = getDatabase();
  const me = guild.members.me;
  if (!me) throw new Error('VenomBot guild member state is unavailable; reinvite the bot and retry onboarding.');
  const requiredPermissions = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageWebhooks,
  ];
  const missingPermissions = requiredPermissions.filter((permission) => !me.permissions.has(permission));
  if (missingPermissions.length) {
    throw new Error('VenomBot requires View Channels, Manage Channels and Manage Webhooks before provisioning.');
  }

  const existing = db
    .prepare('SELECT * FROM channels WHERE guild_id = ?')
    .get(guild.id) as any;
  if (existing) {
    const channelIds = [
      existing.category_id, existing.admin_hub_id, existing.console_recv_id,
      existing.console_send_id, existing.killfeed_channel_id,
    ].filter(Boolean) as string[];
    const channels = await Promise.all(channelIds.map(async (id) =>
      guild.channels.cache.get(id) ?? await guild.channels.fetch(id).catch(() => null)));
    const webhooks = await guild.fetchWebhooks().catch(() => null);
    const auditWebhookUrl = resolveRuntimeWebhookUrl(guild.id, 'audit');
    const consoleWebhookUrl = resolveRuntimeWebhookUrl(guild.id, 'console');
    const killfeedWebhookUrl = resolveRuntimeWebhookUrl(guild.id, 'killfeed');
    const webhookIds = [existing.audit_webhook_id, existing.console_webhook_id, existing.killfeed_webhook_id]
      .filter(Boolean) as string[];
    if (webhooks) await migratePersistedDiscordBrand(guild, existing, channels, webhooks);
    const healthy = channels.length === 5 && channels.every(Boolean)
      && webhooks != null && webhookIds.length === 3 && webhookIds.every((id) => webhooks.has(id))
      && auditWebhookUrl != null && consoleWebhookUrl != null && killfeedWebhookUrl != null;
    if (healthy) {
      return {
        categoryId: existing.category_id,
        adminHubId: existing.admin_hub_id,
        consoleRecvId: existing.console_recv_id,
        consoleSendId: existing.console_send_id,
        auditWebhookUrl: auditWebhookUrl!,
        consoleWebhookUrl: consoleWebhookUrl!,
      };
    }
    if (!webhooks) {
      throw new Error('VenomBot could not verify Discord webhooks; layout repair was stopped to avoid duplicates.');
    }

    const createCategory = async () => guild.channels.create({
      name: CATEGORY_NAME,
      type: ChannelType.GuildCategory,
      permissionOverwrites: [
        { id: guild.roles.everyone, deny: [PermissionFlagsBits.ViewChannel] },
        {
          id: guild.members.me!.id,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageWebhooks],
        },
      ],
    });
    const category = channels[0] ?? await createCategory();
    const ensureText = async (current: any, name: string): Promise<TextChannel> => {
      if (current) {
        if (current.parentId !== category.id && typeof current.setParent === 'function') {
          await current.setParent(category.id, { lockPermissions: false }).catch(() => undefined);
        }
        return current as TextChannel;
      }
      return await guild.channels.create({ name, type: ChannelType.GuildText, parent: category.id }) as TextChannel;
    };
    const adminHub = await ensureText(channels[1], CH_ADMIN);
    const consoleRecv = await ensureText(channels[2], CH_RECV);
    const consoleSend = await ensureText(channels[3], CH_SEND);
    const killfeedChannel = await ensureText(channels[4], CH_KILLFEED);

    const ensureWebhook = async (
      id: string | null,
      url: string | null,
      channel: TextChannel,
      suffix: string,
    ): Promise<{ id: string; url: string }> => {
      if (id && url && webhooks.has(id)) return { id, url };
      const hook = await channel.createWebhook({
        name: BRAND.webhookNames[suffix as 'audit' | 'console' | 'killfeed'],
        avatar: resolveWebhookAvatar(suffix === 'audit' ? 'admin' : suffix as 'console' | 'killfeed', guild) ?? undefined,
        reason: 'VenomBot targeted layout repair',
      });
      return { id: hook.id, url: `https://discord.com/api/webhooks/${hook.id}/${hook.token}` };
    };
    const auditHook = await ensureWebhook(existing.audit_webhook_id, auditWebhookUrl, adminHub, 'audit');
    const consoleHook = await ensureWebhook(existing.console_webhook_id, consoleWebhookUrl, consoleRecv, 'console');
    const killfeedHook = await ensureWebhook(existing.killfeed_webhook_id, killfeedWebhookUrl, killfeedChannel, 'killfeed');

    db.transaction(() => {
      db.prepare(`UPDATE channels SET
        category_id=?, admin_hub_id=?, console_recv_id=?, console_send_id=?,
        audit_webhook_id=?, audit_webhook_url=?, console_webhook_id=?, console_webhook_url=?,
        killfeed_channel_id=?, killfeed_webhook_id=?, killfeed_webhook_url=?
        WHERE guild_id=?`).run(
        category.id, adminHub.id, consoleRecv.id, consoleSend.id,
        auditHook.id, ENCRYPTED_WEBHOOK_MARKER, consoleHook.id, ENCRYPTED_WEBHOOK_MARKER,
        killfeedChannel.id, killfeedHook.id, ENCRYPTED_WEBHOOK_MARKER, guild.id,
      );
      persistRuntimeWebhookUrl(guild.id, 'audit', auditHook.url);
      persistRuntimeWebhookUrl(guild.id, 'console', consoleHook.url);
      persistRuntimeWebhookUrl(guild.id, 'killfeed', killfeedHook.url);
    })();
    log.warn({ guildId: guild.id }, 'stale VenomBot layout detected; repaired missing Discord resources');
    return {
      categoryId: category.id,
      adminHubId: adminHub.id,
      consoleRecvId: consoleRecv.id,
      consoleSendId: consoleSend.id,
      auditWebhookUrl: auditHook.url,
      consoleWebhookUrl: consoleHook.url,
    };
  }

  const category = await guild.channels.create({
    name: CATEGORY_NAME,
    type: ChannelType.GuildCategory,
    permissionOverwrites: [
      { id: guild.roles.everyone, deny: [PermissionFlagsBits.ViewChannel] },
      {
        id: guild.members.me!.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageWebhooks,
        ],
      },
    ],
  });

  const adminHub = await guild.channels.create({
    name: CH_ADMIN,
    type: ChannelType.GuildText,
    parent: category.id,
  });
  const consoleRecv = await guild.channels.create({
    name: CH_RECV,
    type: ChannelType.GuildText,
    parent: category.id,
  });
  const consoleSend = await guild.channels.create({
    name: CH_SEND,
    type: ChannelType.GuildText,
    parent: category.id,
  });
  const killfeedChannel = await guild.channels.create({
    name: CH_KILLFEED,
    type: ChannelType.GuildText,
    parent: category.id,
  });

  const auditHook = await (adminHub as TextChannel).createWebhook({
    name: BRAND.webhookNames.audit,
    avatar: resolveWebhookAvatar('admin', guild) ?? undefined,
    reason: 'VenomBot bootstrap',
  });
  const consoleHook = await (consoleRecv as TextChannel).createWebhook({
    name: BRAND.webhookNames.console,
    avatar: resolveWebhookAvatar('console', guild) ?? undefined,
    reason: 'VenomBot bootstrap',
  });
  const killfeedHook = await (killfeedChannel as TextChannel).createWebhook({
    name: BRAND.webhookNames.killfeed,
    avatar: resolveWebhookAvatar('killfeed', guild) ?? undefined,
    reason: 'VenomBot bootstrap — killfeed',
  });

  const auditWebhookUrl = `https://discord.com/api/webhooks/${auditHook.id}/${auditHook.token}`;
  const consoleWebhookUrl = `https://discord.com/api/webhooks/${consoleHook.id}/${consoleHook.token}`;
  const killfeedWebhookUrl = `https://discord.com/api/webhooks/${killfeedHook.id}/${killfeedHook.token}`;

  db.transaction(() => {
    db.prepare(`
      INSERT INTO channels
        (guild_id, category_id, admin_hub_id, console_recv_id, console_send_id,
         audit_webhook_id, audit_webhook_url, console_webhook_id, console_webhook_url,
         killfeed_channel_id, killfeed_webhook_id, killfeed_webhook_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      guild.id,
      category.id,
      adminHub.id,
      consoleRecv.id,
      consoleSend.id,
      auditHook.id,
      ENCRYPTED_WEBHOOK_MARKER,
      consoleHook.id,
      ENCRYPTED_WEBHOOK_MARKER,
      killfeedChannel.id,
      killfeedHook.id,
      ENCRYPTED_WEBHOOK_MARKER,
    );
    persistRuntimeWebhookUrl(guild.id, 'audit', auditWebhookUrl);
    persistRuntimeWebhookUrl(guild.id, 'console', consoleWebhookUrl);
    persistRuntimeWebhookUrl(guild.id, 'killfeed', killfeedWebhookUrl);
  })();

  log.info({ guildId: guild.id, categoryId: category.id }, 'VenomBot layout created');

  try {
    const welcomeHook = await (adminHub as TextChannel).createWebhook({
      name: BRAND.webhookNames.welcome,
      reason: 'VenomBot first-run welcome',
    });
    const wh = new WebhookClient({
      url: `https://discord.com/api/webhooks/${welcomeHook.id}/${welcomeHook.token}`,
    });
    await wh.send({
      username: 'VenomBot',
      embeds: [
        infoEmbed(
          [
            '**VenomBot is installed in this guild.**',
            '',
            '1. Set operator roles: `/admin roles kind:Operator`',
            '2. Set admin roles:    `/admin roles kind:Admin`',
            '3. Set owner roles:    `/admin roles kind:Owner` (for `/admin` access)',
            '4. Add a server:       `/server add` (opens a modal)',
            '5. Send commands:      in `#console-sender`, type `prod say hello`',
            '',
            'Console output appears in `#console-receiver`.',
          ].join('\n'),
          'Welcome to VenomBot',
        ),
      ],
    });
  } catch (e) {
    log.warn({ err: e, guildId: guild.id }, 'welcome message failed (non-fatal)');
  }

  return {
    categoryId: category.id,
    adminHubId: adminHub.id,
    consoleRecvId: consoleRecv.id,
    consoleSendId: consoleSend.id,
    auditWebhookUrl,
    consoleWebhookUrl,
  };
}

export async function ensureKillfeedLayout(
  guild: Guild,
): Promise<{ channelId: string; webhookUrl: string } | null> {
  const log = getLogger();
  const db = getDatabase();

  const row = getChannelsRow(guild.id);
  if (!row) return null;
  if (row.killfeedChannelId && row.killfeedWebhookUrl) {
    return {
      channelId: row.killfeedChannelId,
      webhookUrl: row.killfeedWebhookUrl,
    };
  }

  const killfeedChannel = await guild.channels.create({
    name: CH_KILLFEED,
    type: ChannelType.GuildText,
    parent: row.categoryId,
  });
  const hook = await (killfeedChannel as TextChannel).createWebhook({
    name: BRAND.webhookNames.killfeed,
    avatar: resolveWebhookAvatar('killfeed', guild) ?? undefined,
    reason: 'VenomBot patch — killfeed channel',
  });
  const webhookUrl = `https://discord.com/api/webhooks/${hook.id}/${hook.token}`;

  setKillfeedLayout(guild.id, {
    channelId: killfeedChannel.id,
    webhookId: hook.id,
    webhookUrl,
  });

  log.info(
    { guildId: guild.id, channelId: killfeedChannel.id, categoryId: row.categoryId },
    'killfeed layout patched in',
  );

  return { channelId: killfeedChannel.id, webhookUrl };
}

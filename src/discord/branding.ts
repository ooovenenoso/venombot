import type { Guild } from 'discord.js';
import { BRAND } from '../brand.js';

export enum EmbedBrand {
  Primary = 'Primary',
  Success = 'Success',
  Warning = 'Warning',
  Danger  = 'Danger',
  Info    = 'Info',
  Neutral = 'Neutral',
}

export const BRAND_HEX: Record<EmbedBrand, number> = {
  [EmbedBrand.Primary]: BRAND.primaryColor,
  [EmbedBrand.Success]: BRAND.successColor,
  [EmbedBrand.Warning]: BRAND.warningColor,
  [EmbedBrand.Danger]:  BRAND.dangerColor,
  [EmbedBrand.Info]:    BRAND.infoColor,
  [EmbedBrand.Neutral]: BRAND.neutralColor,
};

export const BRAND_FOOTER = BRAND.footer;
export const BRAND_VERSION = '0.1.0';

export type WebhookAvatarKind = 'admin' | 'console' | 'killfeed';

/**
 * Resolve the avatar URL used for a webhook. We reuse the bot's own
 * avatar (set on the bot's user account, visible in any guild the bot
 * is in) so every webhook posted by the bridge visually matches the
 * bot. If the bot has no custom avatar (i.e. it shows Discord's default
 * blue), we return null and the webhook falls back to Discord's default
 * — better than forcing a junk URL.
 *
 * `guild` is the Discord guild where the webhook is being created. The
 * bot's per-guild member is `guild.members.me`. The avatar URL of the
 * user is identical across guilds (it's a user property, not a guild
 * member property), but we go through the member to get a resolved URL
 * with the right `size` and `extension` query params.
 */
export function resolveWebhookAvatar(
  _kind: WebhookAvatarKind,
  guild?: Guild,
): string | null {
  if (!guild) return null;
  const me = guild.members.me;
  if (!me) return null;
  const user = me.user;
  // displayAvatarURL returns the user-uploaded avatar if one exists,
  // otherwise the default Discord avatar URL. We only want to forward
  // a custom avatar (otherwise the default would still work but wastes
  // a round-trip in some Discord clients).
  if (!user.avatar) return null;
  return user.displayAvatarURL({ size: 256, extension: 'png' });
}
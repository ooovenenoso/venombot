import { describe, it, expect, vi } from 'vitest';
import { resolveWebhookAvatar } from '~/discord/branding.js';

function fakeGuild(avatar: string | null) {
  return {
    members: {
      me: avatar === null
        ? null
        : {
            user: {
              avatar,
              displayAvatarURL: vi.fn().mockReturnValue('https://cdn.discordapp.com/avatars/123/abc.png?size=256'),
            },
          },
    },
  } as any;
}

describe('resolveWebhookAvatar (use bot avatar for webhooks)', () => {
  it('returns null when no guild is provided', () => {
    expect(resolveWebhookAvatar('admin')).toBeNull();
    expect(resolveWebhookAvatar('console')).toBeNull();
  });

  it('returns null when guild.members.me is null (rare race)', () => {
    expect(resolveWebhookAvatar('admin', fakeGuild(null))).toBeNull();
  });

  it('returns null when the bot has no custom avatar (Discord default)', () => {
    const guild = fakeGuild(null);
    // user.avatar is null (default), members.me exists
    guild.members.me = { user: { avatar: null, displayAvatarURL: vi.fn() } };
    expect(resolveWebhookAvatar('admin', guild)).toBeNull();
  });

  it('returns the bot avatar URL when the bot has a custom avatar', () => {
    const guild = fakeGuild('custom_avatar_hash');
    const url = resolveWebhookAvatar('admin', guild);
    expect(url).toBe('https://cdn.discordapp.com/avatars/123/abc.png?size=256');
    expect(guild.members.me.user.displayAvatarURL).toHaveBeenCalledWith({
      size: 256,
      extension: 'png',
    });
  });

  it('does not depend on the kind (admin vs console get the same URL)', () => {
    const guild = fakeGuild('custom_avatar_hash');
    expect(resolveWebhookAvatar('admin', guild)).toBe(
      resolveWebhookAvatar('console', guild),
    );
  });
});

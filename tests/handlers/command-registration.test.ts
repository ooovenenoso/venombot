import { describe, expect, it } from 'vitest';
import { getDiscordCommandRegistrationBodies, venomInteractionEntitlementAction } from '~/handlers/interaction-create.js';

describe('staged Discord command registration', () => {
  const commands = [{ name: 'venom' }, { name: 'server' }, { name: 'rce' }];

  it('publishes only the recovery-safe /venom command globally', () => {
    const bodies = getDiscordCommandRegistrationBodies('staged', commands);
    expect(bodies.global).toEqual([{ name: 'venom' }]);
    expect(bodies.guild).toEqual(commands);
  });

  it('keeps onboarding and Control Center interactions available as billing recovery routes', () => {
    expect(venomInteractionEntitlementAction('venom', 'servers', '')).toBe('billing');
    expect(venomInteractionEntitlementAction('venom', 'diagnostics', '')).toBe('read');
    expect(venomInteractionEntitlementAction(null, null, 'venom-onboarding-server:g:s')).toBe('billing');
    expect(venomInteractionEntitlementAction(null, null, 'venom-control:refresh')).toBe('billing');
    expect(venomInteractionEntitlementAction(null, null, 'other:button')).toBe('operate');
  });

  it('keeps explicit guild, global and both behavior deterministic', () => {
    expect(getDiscordCommandRegistrationBodies('guild', commands)).toEqual({ global: [], guild: commands });
    expect(getDiscordCommandRegistrationBodies('global', commands)).toEqual({ global: commands, guild: [] });
    expect(getDiscordCommandRegistrationBodies('both', commands)).toEqual({ global: commands, guild: commands });
  });
});

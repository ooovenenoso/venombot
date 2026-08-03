import type { Guild } from 'discord.js';
import { ensureBridgeLayout } from '../discord/auto-config.js';
import { getLogger } from '../logger.js';
import { upsertTenant } from '../db/repositories/tenants.js';
import {
  bootstrapInternalVenomTenants,
  ensurePendingVenomSubscription,
  upsertVenomTenantOwner,
} from '../db/repositories/venom-saas.js';
import { authorizeVenomAccess } from '../saas/membership.js';
import { loadEnv } from '../env.js';

export async function onGuildCreate(guild: Guild): Promise<void> {
  const log = getLogger();
  try {
    const env = loadEnv();
    upsertTenant(guild.id, guild.name);
    ensurePendingVenomSubscription(guild.id);
    if (guild.ownerId) upsertVenomTenantOwner(guild.id, guild.ownerId, 'discord_guild_owner');
    if (env.VENOM_INTERNAL_GUILD_IDS.includes(guild.id)) {
      bootstrapInternalVenomTenants([guild.id]);
    }

    const gate = authorizeVenomAccess(
      { guildId: guild.id, action: 'provision' },
      env.VENOM_ENTITLEMENT_MODE,
    );
    if (gate.wouldDeny) {
      log.warn(
        {
          guildId: guild.id,
          membershipStatus: gate.membershipStatus,
          reason: gate.reason,
          mode: gate.mode,
        },
        'VenomBot membership gate would deny guild provisioning',
      );
    }
    if (!gate.allowed) {
      log.info(
        { guildId: guild.id, membershipStatus: gate.membershipStatus },
        'guild recorded as pending; layout provisioning deferred until membership activation',
      );
      return;
    }
    await ensureBridgeLayout(guild);
  } catch (e) {
    log.error({ err: e, guildId: guild.id }, 'onGuildCreate failed');
  }
}
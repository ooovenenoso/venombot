import type { GuildMember, ChatInputCommandInteraction, ModalSubmitInteraction, ButtonInteraction } from 'discord.js';
import { PermissionFlagsBits } from 'discord.js';
import { isVenomTenantOwner } from '../db/repositories/venom-saas.js';
import { listRolesByKind } from '../db/repositories/roles.js';
import { errorEmbed } from './embed-helpers.js';

export function hasAnyRole(member: GuildMember, roleIds: string[]): boolean {
  if (roleIds.length === 0) return true;
  const memberRoles = new Set(member.roles.cache.keys());
  return roleIds.some((id) => memberRoles.has(id));
}

export type AuthzKind = 'owner' | 'admin' | 'operator';

const ORDER: AuthzKind[] = ['operator', 'admin', 'owner'];

export function memberHasAuthority(
  guildId: string,
  member: any,
  kind: AuthzKind,
): boolean {
  const idx = ORDER.indexOf(kind);
  const allowed = ORDER.slice(idx);
  const allRoleIds = allowed.flatMap((k) =>
    listRolesByKind(guildId, k).map((r) => r.roleId),
  );
  if (allRoleIds.length === 0) return false;
  // Always allow the configured role IDs (Discord roles).
  if (hasAnyRole(member, allRoleIds)) return true;
  // Also allow direct user-ID entries — useful when no admin role is set
  // yet and the operator wants to bootstrap themselves via SQL.
  const userId = member?.user?.id ?? member?.id;
  if (userId && allRoleIds.includes(String(userId))) return true;
  return false;
}

export async function requireAuthz(
  interaction: ChatInputCommandInteraction | ModalSubmitInteraction | ButtonInteraction,
  kind: AuthzKind,
): Promise<boolean> {
  if (!interaction.guildId || !interaction.member) {
    if ('reply' in interaction && interaction.isRepliable?.() && !interaction.replied) {
      await interaction.reply({
        embeds: [errorEmbed('This command must be used in a guild.')],
        ephemeral: true,
      });
    }
    return false;
  }
  if (!memberHasAuthority(interaction.guildId, interaction.member as any, kind)) {
    if ('reply' in interaction && interaction.isRepliable?.() && !interaction.replied) {
      await interaction.reply({
        embeds: [errorEmbed(`You need the **${kind}** role.`)],
        ephemeral: true,
      });
    }
    return false;
  }
  return true;
}

export async function requireVenomSetupAuthority(
  interaction: ChatInputCommandInteraction | ModalSubmitInteraction | ButtonInteraction,
): Promise<boolean> {
  const guildId = interaction.guildId;
  const userId = interaction.user?.id;
  const guildOwnerId = interaction.guild?.ownerId;
  const hasManageGuild = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) === true;
  const authorized = Boolean(
    guildId && userId && (
      guildOwnerId === userId
      || hasManageGuild
      || isVenomTenantOwner(guildId, userId)
      || (interaction.member && memberHasAuthority(guildId, interaction.member as any, 'owner'))
    ),
  );
  if (authorized) return true;
  if (interaction.isRepliable?.() && !interaction.replied && !interaction.deferred) {
    await interaction.reply({
      embeds: [errorEmbed('You must be the Discord guild owner, have **Manage Server**, or be a verified VenomBot billing owner.')],
      ephemeral: true,
    });
  }
  return false;
}
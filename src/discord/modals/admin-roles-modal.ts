import {
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
} from 'discord.js';
import {
  addRole,
  type RoleKind,
} from '../../db/repositories/roles.js';
import { errorEmbed, successEmbed } from '../embed-helpers.js';
import { postAudit } from '../audit.js';
import { discordIdSchema } from '../../util/validation.js';

export const ADMIN_ROLES_PREFIX = 'admin-roles';
export const ADMIN_ROLES_CUSTOM_ID = (guildId: string, kind: RoleKind) =>
  `${ADMIN_ROLES_PREFIX}:${guildId}:${kind}`;

const KIND_LABELS: Record<RoleKind, string> = {
  owner: 'Owner',
  admin: 'Admin',
  operator: 'Operator',
};

export function buildAdminRolesModal(
  guildId: string,
  kind: RoleKind,
): ModalBuilder {
  const ids = new TextInputBuilder()
    .setCustomId('role_ids')
    .setLabel(`Comma-separated role IDs for ${KIND_LABELS[kind]}`)
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(2000)
    .setPlaceholder('123456789012345678, 987654321098765432');
  return new ModalBuilder()
    .setCustomId(ADMIN_ROLES_CUSTOM_ID(guildId, kind))
    .setTitle(`Set ${KIND_LABELS[kind]} roles`)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(ids));
}

export async function handleAdminRolesSubmit(interaction: any): Promise<void> {
  const [, guildId, kind] = interaction.customId.split(':') as [
    string,
    string,
    RoleKind,
  ];
  const raw = interaction.fields.getTextInputValue('role_ids');
  const ids = raw.split(',').map((s: string) => s.trim()).filter(Boolean);
  if (ids.length === 0) {
    await interaction.reply({
      embeds: [errorEmbed('No role IDs provided.')],
      ephemeral: true,
    });
    return;
  }
  for (const id of ids) {
    const parsed = discordIdSchema.safeParse(id);
    if (!parsed.success) {
      await interaction.reply({
        embeds: [errorEmbed(`Invalid Discord ID: ${id}.`)],
        ephemeral: true,
      });
      return;
    }
    addRole(guildId, kind, id);
  }
  await postAudit({
    guildId,
    actorId: interaction.user.id,
    actorTag: interaction.user.tag,
    action: 'admin.roles.set',
    target: kind,
    details: `set ${ids.length} role(s)`,
  });
  await interaction.reply({
    embeds: [successEmbed(`Set ${ids.length} ${kind} role(s).`)],
    ephemeral: true,
  });
}
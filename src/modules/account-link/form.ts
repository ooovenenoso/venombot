import {
  errorEmbed,
  successEmbed,
} from '../../discord/embed-helpers.js';
import {
  upsertLinkedAccount,
  getLinkedAccount,
  LinkedAccountExistsError,
  type LinkedPlatform,
} from './repository.js';
import {
  parseLinkModalCustomId,
  postLinkAnnouncement,
} from './command.js';
import { postAudit } from '../../discord/audit.js';
import { MessageFlags, type ModalSubmitInteraction } from 'discord.js';

async function mod400(interaction: ModalSubmitInteraction, message: string): Promise<void> {
  await interaction.reply({
    embeds: [errorEmbed(message)],
    flags: MessageFlags.Ephemeral,
  });
}

export async function handleLinkSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const parsed = parseLinkModalCustomId(interaction.customId);
  if (!parsed) {
    await mod400(interaction, 'Invalid form submission.');
    return;
  }
  const { kind, guildId, platform, userId } = parsed;
  if (interaction.user.id !== userId) {
    await mod400(interaction, 'This form is not for you.');
    return;
  }

  const ingameName = (interaction.fields.getTextInputValue('ingame_name') ?? '').trim();
  if (!ingameName) {
    await mod400(interaction, 'In-game name is required.');
    return;
  }
  if (ingameName.length > 32) {
    await mod400(interaction, 'In-game name is too long (max 32 chars).');
    return;
  }

  if (kind === 'create') {
    await handleCreate(interaction, {
      guildId,
      serverId: parsed.serverId,
      platform,
      ign: ingameName,
      userId,
      tag: interaction.user.tag,
    });
    return;
  }

  // kind === 'edit'
  await handleEdit(interaction, {
    guildId,
    serverId: parsed.serverId,
    platform,
    ign: ingameName,
    userId,
    tag: interaction.user.tag,
  });
}

async function handleCreate(
  interaction: ModalSubmitInteraction,
  ctx: {
    guildId: string;
    serverId: string;
    platform: LinkedPlatform;
    ign: string;
    userId: string;
    tag: string;
  },
): Promise<void> {
  try {
    upsertLinkedAccount({
      guildId: ctx.guildId,
      serverId: ctx.serverId,
      discordId: ctx.userId,
      discordTag: ctx.tag,
      ingameName: ctx.ign,
      platform: ctx.platform,
    });

    await postAudit({
      guildId: ctx.guildId,
      actorId: ctx.userId,
      actorTag: ctx.tag,
      action: 'account.link.create',
      target: `${ctx.serverId}:${ctx.ign}`,
      details: `platform=${ctx.platform}`,
    });

    await interaction.reply({
      embeds: [
        successEmbed(
          `Linked **${ctx.ign}** (${ctx.platform.toUpperCase()}) to your Discord on \`${ctx.serverId}\`.`,
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });

    await postLinkAnnouncement(ctx.guildId, ctx.serverId, 'create', {
      ingameName: ctx.ign,
      discordTag: ctx.tag,
    }).catch(() => {});
  } catch (e) {
    if (e instanceof LinkedAccountExistsError) {
      await interaction.reply({
        embeds: [
          errorEmbed(
            `The in-game name **${ctx.ign}** is already linked to <@${e.existing.discordId}> (${e.existing.discordTag}) on this server. They need to unlink first.`,
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    throw e;
  }
}

async function handleEdit(
  interaction: ModalSubmitInteraction,
  ctx: {
    guildId: string;
    serverId: string;
    platform: LinkedPlatform;
    ign: string;
    userId: string;
    tag: string;
  },
): Promise<void> {
  const existing = getLinkedAccount(ctx.guildId, ctx.serverId, ctx.userId);
  if (!existing) {
    await interaction.reply({
      embeds: [
        errorEmbed(
          `Your link on \`${ctx.serverId}\` no longer exists (probably unlinked by another session). Run \`/link create\` again.`,
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (existing.ingameName === ctx.ign) {
    await interaction.reply({
      embeds: [successEmbed(`No change — your ingame name is already **${ctx.ign}**.`)],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const oldIgn = existing.ingameName;

  try {
    upsertLinkedAccount({
      guildId: ctx.guildId,
      serverId: ctx.serverId,
      discordId: ctx.userId,
      discordTag: ctx.tag,
      ingameName: ctx.ign,
      platform: ctx.platform,
    });

    await postAudit({
      guildId: ctx.guildId,
      actorId: ctx.userId,
      actorTag: ctx.tag,
      action: 'account.link.edit',
      target: `${ctx.serverId}:${oldIgn}->${ctx.ign}`,
      details: `platform=${ctx.platform}`,
    });

    await interaction.reply({
      embeds: [
        successEmbed(
          `Updated link on \`${ctx.serverId}\`: **${oldIgn}** → **${ctx.ign}**.`,
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });

    await postLinkAnnouncement(ctx.guildId, ctx.serverId, 'edit', {
      ingameName: oldIgn,
      newIngameName: ctx.ign,
    }).catch(() => {});
  } catch (e) {
    if (e instanceof LinkedAccountExistsError) {
      await interaction.reply({
        embeds: [
          errorEmbed(
            `The in-game name **${ctx.ign}** is already linked to <@${e.existing.discordId}> (${e.existing.discordTag}) on this server. They need to unlink first.`,
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    throw e;
  }
}

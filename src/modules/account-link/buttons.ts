import {
  errorEmbed,
  successEmbed,
} from '../../discord/embed-helpers.js';
import {
  getLinkedAccount,
  unlinkByDiscord,
} from './repository.js';
import {
  parseUnlinkButtonCustomId,
  postLinkAnnouncement,
} from './command.js';
import { postAudit } from '../../discord/audit.js';
import {
  MessageFlags,
  type ButtonInteraction,
  type AnySelectMenuInteraction,
} from 'discord.js';

/**
 * Handle the "Cancel" button on the unlink confirmation. Just dismisses
 * the embed; nothing destructive to do.
 */
export async function handleLinkCancelUnlink(
  interaction: ButtonInteraction | AnySelectMenuInteraction,
): Promise<void> {
  if (!interaction.isButton()) {
    return; // only buttons get here, but type-narrow defensively
  }
  // customId shape: `link-unlink-cancel:<userId>`. We currently allow
  // anyone to click Cancel — no destructive operation is taken.
  await interaction.update({
    embeds: [
      successEmbed('Unlink cancelled.'),
    ],
    components: [],
  });
}

/**
 * Handle the "Confirm unlink" button press. Validates that the press
 * came from the same user that owns the link and that the link still
 * exists, then deletes and broadcasts.
 */
export async function handleLinkConfirmUnlink(
  interaction: ButtonInteraction | AnySelectMenuInteraction,
): Promise<void> {
  if (!interaction.isButton()) {
    return;
  }
  const parsed = parseUnlinkButtonCustomId(interaction.customId);
  if (!parsed) {
    await interaction.reply({
      embeds: [errorEmbed('Invalid unlink confirmation.')],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const { guildId, serverId, userId } = parsed;
  if (interaction.user.id !== userId) {
    await interaction.reply({
      embeds: [
        errorEmbed('This confirmation is not for you.'),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const existing = getLinkedAccount(guildId, serverId, userId);
  if (!existing) {
    await interaction.update({
      embeds: [
        errorEmbed(
          `Your link on \`${serverId}\` no longer exists. It may have been removed already.`,
        ),
      ],
      components: [],
    });
    return;
  }

  const removed = unlinkByDiscord(guildId, serverId, userId);
  if (!removed) {
    await interaction.update({
      embeds: [
        errorEmbed(`Failed to unlink on \`${serverId}\`. Please try again.`),
      ],
      components: [],
    });
    return;
  }

  await postAudit({
    guildId,
    actorId: userId,
    actorTag: interaction.user.tag,
    action: 'account.link.unlink',
    target: `${serverId}:${existing.ingameName}`,
    details: '',
  });

  await interaction.update({
    embeds: [
      successEmbed(
        `Unlinked **${existing.ingameName}** (${existing.platform.toUpperCase()}) from your Discord on \`${serverId}\`.`,
      ),
    ],
    components: [],
  });

  await postLinkAnnouncement(guildId, serverId, 'unlink', {
    ingameName: existing.ingameName,
  }).catch(() => {});
}

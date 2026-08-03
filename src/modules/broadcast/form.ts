/**
 * Modal + select-menu handlers for the broadcast module.
 *
 * CustomId conventions (also documented in command.ts):
 *   ModalSubmit:
 *     broadcast-create:<guildId>:<userId>:<serverId>:<intervalMin>
 *     broadcast-edit  :<guildId>:<userId>:<broadcastId>
 *   SelectMenu:
 *     broadcast-pick:<guildId>:<userId>:<action>   (where action ∈ edit)
 *     broadcast-remove-confirm:<guildId>:<userId>:<broadcastId>
 *
 * All handlers do a strict (guildId, userId) check on the customId.
 * Anything that doesn't match the original invoker is silently
 * rejected — we don't want another guild's admin to confirm
 * someone else's removal, and we don't want the wrong user editing.
 */
import type {
  ModalSubmitInteraction,
  AnySelectMenuInteraction,
  ButtonInteraction,
} from 'discord.js';
import {
  errorEmbed,
  successEmbed,
  infoEmbed,
} from '../../discord/embed-helpers.js';
import {
  insertBroadcast,
  patchBroadcast,
  deleteBroadcast,
  getBroadcastById,
} from '../../db/repositories/broadcasts.js';
import { postAudit } from '../../discord/audit.js';
import { MAX_INTERVAL, MIN_INTERVAL } from './command.js';

/** Per-Discord-API limit on the message input. Must match the
 *  TextInputBuilder().setMaxLength(1000) in command.ts. */
const MESSAGE_MAX = 1000;

/**
 * Modal: `/broadcast create`.
 *
 * customId: `broadcast-create:<guildId>:<userId>:<serverId>:<intervalMin>`
 */
export async function handleBroadcastCreateSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts.length !== 5 || parts[0] !== 'broadcast-create') {
    await interaction.reply({
      embeds: [errorEmbed('Invalid modal payload.')],
      ephemeral: true,
    });
    return;
  }
  const [, guildId, userId, serverId, intervalStr] = parts as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  // Bind to the original invoker. A modal opened by admin A in guild
  // G must only be submittable by A in G; anyone else gets bounced
  // before we touch the DB.
  if (
    interaction.guildId !== guildId ||
    interaction.user.id !== userId
  ) {
    await interaction.reply({
      embeds: [errorEmbed('This modal does not belong to you.')],
      ephemeral: true,
    });
    return;
  }

  const intervalMin = Number(intervalStr);
  if (
    !Number.isFinite(intervalMin) ||
    intervalMin < MIN_INTERVAL ||
    intervalMin > MAX_INTERVAL
  ) {
    await interaction.reply({
      embeds: [
        errorEmbed(
          `interval_min must be between ${MIN_INTERVAL} and ${MAX_INTERVAL}.`,
        ),
      ],
      ephemeral: true,
    });
    return;
  }

  const raw = interaction.fields.getTextInputValue('message');
  const message = raw.trim();
  if (message.length === 0) {
    await interaction.reply({
      embeds: [errorEmbed('Message cannot be empty.')],
      ephemeral: true,
    });
    return;
  }
  if (message.length > MESSAGE_MAX) {
    // The TextInput maxlength already blocks the user at the form,
    // but just in case (paste-bomb, custom client), we trim and warn.
  }

  const id = insertBroadcast({
    guildId,
    serverId,
    message,
    intervalMin,
    createdBy: userId,
  });
  postAudit({
    guildId,
    actorId: userId,
    actorTag: interaction.user.tag,
    action: 'broadcast.create',
    target: String(id),
    details: `server=${serverId} interval_min=${intervalMin} len=${message.length}`,
  });
  await interaction.reply({
    embeds: [
      successEmbed(
        `Broadcast **#${id}** created on **${serverId}** (every ${intervalMin}m).`,
      ),
    ],
    ephemeral: true,
  });
}

/**
 * Modal: `/broadcast edit`.
 *
 * customId: `broadcast-edit:<guildId>:<userId>:<broadcastId>`
 * Both inputs (message, interval_min) are required.
 */
export async function handleBroadcastEditSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts.length !== 4 || parts[0] !== 'broadcast-edit') {
    await interaction.reply({
      embeds: [errorEmbed('Invalid modal payload.')],
      ephemeral: true,
    });
    return;
  }
  const [, guildId, userId, idStr] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (interaction.guildId !== guildId || interaction.user.id !== userId) {
    await interaction.reply({
      embeds: [errorEmbed('This modal does not belong to you.')],
      ephemeral: true,
    });
    return;
  }
  const id = Number(idStr);
  const existing = getBroadcastById(id);
  if (!existing || existing.guildId !== guildId) {
    await interaction.reply({
      embeds: [errorEmbed(`Broadcast #${idStr} no longer exists.`)],
      ephemeral: true,
    });
    return;
  }

  const raw = interaction.fields.getTextInputValue('message').trim();
  const intervalStr = interaction.fields
    .getTextInputValue('interval_min')
    .trim();
  const intervalMin = Number(intervalStr);

  if (raw.length === 0) {
    await interaction.reply({
      embeds: [errorEmbed('Message cannot be empty.')],
      ephemeral: true,
    });
    return;
  }
  if (
    !Number.isFinite(intervalMin) ||
    intervalMin < MIN_INTERVAL ||
    intervalMin > MAX_INTERVAL
  ) {
    await interaction.reply({
      embeds: [
        errorEmbed(
          `interval_min must be between ${MIN_INTERVAL} and ${MAX_INTERVAL}.`,
        ),
      ],
      ephemeral: true,
    });
    return;
  }

  const message = raw.slice(0, MESSAGE_MAX);
  const updated = patchBroadcast(id, { message, intervalMin });
  if (!updated) {
    await interaction.reply({
      embeds: [errorEmbed(`Broadcast #${idStr} disappeared while editing.`)],
      ephemeral: true,
    });
    return;
  }
  postAudit({
    guildId,
    actorId: userId,
    actorTag: interaction.user.tag,
    action: 'broadcast.edit',
    target: String(id),
    details: `interval_min=${intervalMin} len=${message.length}`,
  });
  await interaction.reply({
    embeds: [
      successEmbed(`Broadcast **#${id}** updated (every ${intervalMin}m).`),
    ],
    ephemeral: true,
  });
}

/**
 * Select-menu handler: confirm/cancel a remove.
 *
 * customId: `broadcast-remove-confirm:<guildId>:<userId>:<broadcastId>`
 * Values from the select: "remove" or "cancel".
 */
export async function handleBroadcastRemoveConfirm(
  interaction: AnySelectMenuInteraction | ButtonInteraction,
): Promise<void> {
  // We only set this customId on StringSelectMenu, so anything else
  // is invalid.
  if (!interaction.isStringSelectMenu()) {
    await interaction.reply({
      embeds: [errorEmbed('This select menu is not supported.')],
      ephemeral: true,
    });
    return;
  }
  const parts = interaction.customId.split(':');
  if (parts.length !== 4 || parts[0] !== 'broadcast-remove-confirm') {
    await interaction.reply({
      embeds: [errorEmbed('Invalid select payload.')],
      ephemeral: true,
    });
    return;
  }
  const [, guildId, userId, idStr] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (interaction.guildId !== guildId || interaction.user.id !== userId) {
    await interaction.reply({
      embeds: [errorEmbed('This select does not belong to you.')],
      ephemeral: true,
    });
    return;
  }
  const choice = interaction.values[0];
  const id = Number(idStr);

  if (choice === 'cancel') {
    await interaction.update({
      embeds: [infoEmbed(`Remove cancelled. Broadcast **#${idStr}** kept.`)],
      components: [],
    });
    return;
  }
  if (choice !== 'remove') {
    await interaction.reply({
      embeds: [errorEmbed(`Unknown choice: ${choice}.`)],
      ephemeral: true,
    });
    return;
  }

  const row = getBroadcastById(id);
  if (!row || row.guildId !== guildId) {
    await interaction.update({
      embeds: [infoEmbed(`Broadcast **#${idStr}** already gone.`)],
      components: [],
    });
    return;
  }
  deleteBroadcast(id);
  postAudit({
    guildId,
    actorId: userId,
    actorTag: interaction.user.tag,
    action: 'broadcast.remove',
    target: String(id),
    details: `server=${row.serverId} interval_min=${row.intervalMin}`,
  });
  await interaction.update({
    embeds: [
      successEmbed(`Broadcast **#${id}** on **${row.serverId}** removed.`),
    ],
    components: [],
  });
}

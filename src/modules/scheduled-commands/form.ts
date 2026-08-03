/**
 * Modal + select-menu handlers for the scheduled-commands module.
 *
 * CustomId conventions:
 *   ModalSubmit:
 *     timer-create:<guildId>:<userId>:<serverId>:<intervalMin>
 *     timer-edit  :<guildId>:<userId>:<timerId>
 *   SelectMenu:
 *     timer-remove-confirm:<guildId>:<userId>:<timerId>
 *
 * Same customId-bind pattern as the broadcast module: the handlers
 * refuse to act unless the (guildId, userId) embedded in the
 * customId matches the submitter.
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
  insertScheduledCommand,
  patchScheduledCommand,
  deleteScheduledCommand,
  getScheduledCommandById,
} from '../../db/repositories/scheduled-commands.js';
import { postAudit } from '../../discord/audit.js';
import { MAX_INTERVAL, MIN_INTERVAL, COMMAND_TEXT_MAX } from './command.js';

/** Modal: `/timer create`. */
export async function handleTimerCreateSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts.length !== 5 || parts[0] !== 'timer-create') {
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
  ];
  if (interaction.guildId !== guildId || interaction.user.id !== userId) {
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

  const raw = interaction.fields.getTextInputValue('command_text');
  const commandText = raw.trim();
  if (commandText.length === 0) {
    await interaction.reply({
      embeds: [errorEmbed('Command cannot be empty.')],
      ephemeral: true,
    });
    return;
  }
  if (commandText.length > COMMAND_TEXT_MAX) {
    // Defence-in-depth: the TextInput maxlength already stops the
    // user at the form, but a custom client could paste arbitrary
    // text. Don't refuse outright — just cap. The cmd is opaque so
    // any truncation upstream would surprise the operator; instead
    // surface an error and ask them to shorten.
    await interaction.reply({
      embeds: [
        errorEmbed(
          `Command too long (${commandText.length} > ${COMMAND_TEXT_MAX}).`,
        ),
      ],
      ephemeral: true,
    });
    return;
  }

  const id = insertScheduledCommand({
    guildId,
    serverId,
    commandText,
    intervalMin,
    createdBy: userId,
  });
  postAudit({
    guildId,
    actorId: userId,
    actorTag: interaction.user.tag,
    action: 'timer.create',
    target: String(id),
    details: `server=${serverId} interval_min=${intervalMin} len=${commandText.length}`,
  });
  await interaction.reply({
    embeds: [
      successEmbed(
        `Timer **#${id}** scheduled on **${serverId}** (every ${intervalMin}m).`,
      ),
    ],
    ephemeral: true,
  });
}

/** Modal: `/timer edit`. */
export async function handleTimerEditSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts.length !== 4 || parts[0] !== 'timer-edit') {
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
  ];
  if (interaction.guildId !== guildId || interaction.user.id !== userId) {
    await interaction.reply({
      embeds: [errorEmbed('This modal does not belong to you.')],
      ephemeral: true,
    });
    return;
  }
  const id = Number(idStr);
  const existing = getScheduledCommandById(id);
  if (!existing || existing.guildId !== guildId) {
    await interaction.reply({
      embeds: [errorEmbed(`Timer #${idStr} no longer exists.`)],
      ephemeral: true,
    });
    return;
  }

  const raw = interaction.fields.getTextInputValue('command_text').trim();
  const intervalStr = interaction.fields
    .getTextInputValue('interval_min')
    .trim();
  const intervalMin = Number(intervalStr);

  if (raw.length === 0) {
    await interaction.reply({
      embeds: [errorEmbed('Command cannot be empty.')],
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
  if (raw.length > COMMAND_TEXT_MAX) {
    await interaction.reply({
      embeds: [errorEmbed(`Command too long (max ${COMMAND_TEXT_MAX}).`)],
      ephemeral: true,
    });
    return;
  }

  const updated = patchScheduledCommand(id, {
    commandText: raw,
    intervalMin,
  });
  if (!updated) {
    await interaction.reply({
      embeds: [errorEmbed(`Timer #${idStr} disappeared while editing.`)],
      ephemeral: true,
    });
    return;
  }
  postAudit({
    guildId,
    actorId: userId,
    actorTag: interaction.user.tag,
    action: 'timer.edit',
    target: String(id),
    details: `interval_min=${intervalMin} len=${raw.length}`,
  });
  await interaction.reply({
    embeds: [
      successEmbed(`Timer **#${id}** updated (every ${intervalMin}m).`),
    ],
    ephemeral: true,
  });
}

/** Select-menu: confirm/cancel a remove. */
export async function handleTimerRemoveConfirm(
  interaction: AnySelectMenuInteraction | ButtonInteraction,
): Promise<void> {
  if (!interaction.isStringSelectMenu()) {
    await interaction.reply({
      embeds: [errorEmbed('This select menu is not supported.')],
      ephemeral: true,
    });
    return;
  }
  const parts = interaction.customId.split(':');
  if (parts.length !== 4 || parts[0] !== 'timer-remove-confirm') {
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
      embeds: [infoEmbed(`Remove cancelled. Timer **#${idStr}** kept.`)],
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

  const row = getScheduledCommandById(id);
  if (!row || row.guildId !== guildId) {
    await interaction.update({
      embeds: [infoEmbed(`Timer **#${idStr}** already gone.`)],
      components: [],
    });
    return;
  }
  deleteScheduledCommand(id);
  postAudit({
    guildId,
    actorId: userId,
    actorTag: interaction.user.tag,
    action: 'timer.remove',
    target: String(id),
    details: `server=${row.serverId} interval_min=${row.intervalMin}`,
  });
  await interaction.update({
    embeds: [
      successEmbed(`Timer **#${id}** on **${row.serverId}** removed.`),
    ],
    components: [],
  });
}

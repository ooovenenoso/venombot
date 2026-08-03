/**
 * Modal + select-menu handlers for /kit.
 *
 * CustomId conventions
 * ====================
 *   ModalSubmit:
 *     kit-create:<guildId>:<userId>:<serverId>
 *     kit-edit  :<guildId>:<userId>:<ruleId>
 *   SelectMenu:
 *     kit-remove-confirm:<guildId>:<userId>:<ruleId>
 *
 * Same (guild, user) customId binding as the other modules.
 *
 * Field contract
 * ==============
 *   trigger_quickchat : free text, validated against QUICK_CHAT_CATALOG
 *   kit_name          : non-empty, ≤ KIT_NAME_MAX
 *   cooldown_min      : integer in [MIN_COOLDOWN_MIN, MAX_COOLDOWN_MIN]
 *   requires_link     : 'yes' / 'no'
 *   on_redeem_say     : optional, ≤ SAY_MAX, free-text rich markup
 *   on_cooldown_say   : optional, ≤ SAY_MAX, free-text rich markup
 *   notice_channel    : TEAM / SERVER / LOCAL
 *
 * The admin types each field; nothing is selected.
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
  insertKitRule,
  patchKitRule,
  deleteKitRule,
  getKitRuleById,
  type NoticeChannel,
} from '../../db/repositories/kits.js';
import { postAudit } from '../../discord/audit.js';
import {
  MAX_COOLDOWN_MIN,
  MIN_COOLDOWN_MIN,
  KIT_NAME_MAX,
  SAY_MAX,
} from './command.js';
import {
  isKnownQuickChatEnum,
  QUICK_CHAT_CATALOG,
  quickChatCategoryForEnum,
} from './quickchat-catalog.js';
import { enqueueCommand } from '../command-queue.js';
import { escapeQuotes } from '../../discord/escape.js';

const SAY_FALLBACK_REDEEM = '<color=green><b>Kit delivered.</b></color>';
const SAY_FALLBACK_COOLDOWN =
  '<color=red>Already redeemed. Try again later.</color>';

/**
 * Convert the enum-style quickchat identifier (e.g. `NEED_Wood`)
 * into the operator-facing friendly label (`Wood`). Returns the
 * original string if no friendly label is found in the catalog.
 */
export function quickChatFriendlyName(enumName: string): string {
  const entry = QUICK_CHAT_CATALOG.find((e) => e.enumName === enumName);
  return entry?.friendly ?? enumName;
}

export function buildKitLifecycleSay(
  action: 'created' | 'removed',
  category: string,
  triggerQuickchat: string,
  kitName: string,
): string {
  const label = `${category}: ${quickChatFriendlyName(triggerQuickchat)}`;
  if (action === 'created') {
    return (
      '<color=green>New kit available:</color> ' +
      `<color=yellow><b>${kitName}</b></color> on ` +
      `<color=cyan><b>${label}</b></color>.`
    );
  }
  return (
    '<color=red>Kit removed:</color> ' +
    `<color=yellow><b>${kitName}</b></color> ` +
    `(<color=cyan>${label}</color>).`
  );
}

export function buildKitCooldownSay(args: {
  player: string;
  kit: string;
  remaining: number;
}): string {
  return (
    `<color=red><b>${args.player}</b></color>, ` +
    `<color=yellow><b>${args.kit}</b></color> ` +
    `is on cooldown for <color=orange><b>${args.remaining}</b></color> more min.`
  );
}

/**
 * The default cooldown template operators see in the modal already
 * contains `{player}` and `{kit}` placeholders, so they never need
 * to type the player name themselves.
 */
export const SAY_FALLBACK_COOLDOWN_TEMPLATE =
  '<color=red><b>{player}</b></color>, ' +
  '<color=yellow><b>{kit}</b></color> ' +
  'is on cooldown for <color=orange><b>{remaining_min}</b></color> more min.';

export async function handleKitCreateSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const parts = interaction.customId.split(':');
  // kit-create:<guildId>:<userId>:<serverId>:<triggerQuickchat>
  // Trigger is embedded in the custom id so the modal doesn't need
  // its own TextInput (Discord modals cap TextInputs at 5 rows).
  if (parts.length !== 5 || parts[0] !== 'kit-create') {
    await interaction.reply({
      embeds: [errorEmbed('Invalid modal payload.')],
      ephemeral: true,
    });
    return;
  }
  const [, guildId, userId, serverId, triggerQuickchat] = parts;
  if (interaction.guildId !== guildId || interaction.user.id !== userId) {
    await interaction.reply({
      embeds: [errorEmbed('This modal does not belong to you.')],
      ephemeral: true,
    });
    return;
  }

  // The trigger enum was validated by /kit create before the modal
  // was opened, but defend against crafted custom ids.
  if (!isKnownQuickChatEnum(triggerQuickchat)) {
    await interaction.reply({
      embeds: [
        errorEmbed(
          `Unknown quickchat enum **${triggerQuickchat}** in modal payload.`,
        ),
      ],
      ephemeral: true,
    });
    return;
  }

  const fields = readFields(interaction, triggerQuickchat);
  const errors = validate(fields);
  if (errors.length > 0) {
    await interaction.reply({
      embeds: [errorEmbed(errors.join('\n'))],
      ephemeral: true,
    });
    return;
  }

  const noticeChannel = fields.noticeChannel;
  try {
    const id = insertKitRule({
      guildId,
      serverId,
      kitName: fields.kitName!,
      triggerQuickchat: fields.triggerQuickchat!,
      cooldownMin: fields.cooldownMin!,
      requiresLink: fields.requiresLink!,
      onRedeemSay: fields.onRedeemSay,
      onCooldownSay: fields.onCooldownSay,
      noticeChannel,
      createdBy: userId,
    });
    postAudit({
      guildId,
      actorId: userId,
      actorTag: interaction.user.tag,
      action: 'kit.create',
      target: String(id),
      details: `kit=${fields.kitName} server=${serverId} trigger=${fields.triggerQuickchat}`,
    });
    enqueueCommand({
      guildId,
      serverId,
      cmd: `say ${escapeQuotes(
        buildKitLifecycleSay(
          'created',
          quickChatCategoryForEnum(fields.triggerQuickchat!),
          fields.triggerQuickchat!,
          fields.kitName!,
        ),
      )}`,
    });
    await interaction.reply({
      embeds: [
        successEmbed(
          `Kit rule **#${id}** created on **${serverId}** (${fields.triggerQuickchat} → \`${fields.kitName}\`, every ${fields.cooldownMin}m).`,
        ),
      ],
      ephemeral: true,
    });
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    if (msg.includes('UNIQUE')) {
      await interaction.reply({
        embeds: [
          errorEmbed(
            `A rule for that quickchat already exists on **${serverId}**. Use \`/kit edit\` instead.`,
          ),
        ],
        ephemeral: true,
      });
      return;
    }
    throw e;
  }
}

export async function handleKitEditSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const parts = interaction.customId.split(':');
  // kit-edit:<guildId>:<userId>:<ruleId>:<triggerQuickchat>
  if (parts.length !== 5 || parts[0] !== 'kit-edit') {
    await interaction.reply({
      embeds: [errorEmbed('Invalid modal payload.')],
      ephemeral: true,
    });
    return;
  }
  const [, guildId, userId, idStr, triggerQuickchat] = parts;
  if (interaction.guildId !== guildId || interaction.user.id !== userId) {
    await interaction.reply({
      embeds: [errorEmbed('This modal does not belong to you.')],
      ephemeral: true,
    });
    return;
  }
  const id = Number(idStr);
  const existing = getKitRuleById(id);
  if (!existing || existing.guildId !== guildId) {
    await interaction.reply({
      embeds: [errorEmbed(`Kit rule #${idStr} no longer exists.`)],
      ephemeral: true,
    });
    return;
  }
  const fields = readFields(interaction, triggerQuickchat);
  const errors = validate(fields);
  if (errors.length > 0) {
    await interaction.reply({
      embeds: [errorEmbed(errors.join('\n'))],
      ephemeral: true,
    });
    return;
  }
  try {
    const updated = patchKitRule(id, {
      kitName: fields.kitName!,
      triggerQuickchat: fields.triggerQuickchat!,
      cooldownMin: fields.cooldownMin!,
      requiresLink: fields.requiresLink!,
      onRedeemSay: fields.onRedeemSay,
      onCooldownSay: fields.onCooldownSay,
      noticeChannel: fields.noticeChannel,
    });
    if (!updated) {
      await interaction.reply({
        embeds: [errorEmbed(`Kit rule #${idStr} disappeared while editing.`)],
        ephemeral: true,
      });
      return;
    }
    postAudit({
      guildId,
      actorId: userId,
      actorTag: interaction.user.tag,
      action: 'kit.edit',
      target: String(id),
      details: `trigger=${fields.triggerQuickchat} cooldown=${fields.cooldownMin}`,
    });
    await interaction.reply({
      embeds: [
        successEmbed(`Kit rule **#${id}** updated.`),
      ],
      ephemeral: true,
    });
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    if (msg.includes('UNIQUE')) {
      await interaction.reply({
        embeds: [
          errorEmbed(
            `Another rule already uses quickchat \`${fields.triggerQuickchat}\` on **${existing.serverId}**.`,
          ),
        ],
        ephemeral: true,
      });
      return;
    }
    throw e;
  }
}

export async function handleKitRemoveConfirm(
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
  if (parts.length !== 4 || parts[0] !== 'kit-remove-confirm') {
    await interaction.reply({
      embeds: [errorEmbed('Invalid select payload.')],
      ephemeral: true,
    });
    return;
  }
  const [, guildId, userId, idStr] = parts;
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
      embeds: [infoEmbed(`Remove cancelled. Kit rule **#${idStr}** kept.`)],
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
  const row = getKitRuleById(id);
  if (!row || row.guildId !== guildId) {
    await interaction.update({
      embeds: [infoEmbed(`Kit rule **#${idStr}** already gone.`)],
      components: [],
    });
    return;
  }
  deleteKitRule(id);
  enqueueCommand({
    guildId,
    serverId: row.serverId,
    cmd: `say ${escapeQuotes(
      buildKitLifecycleSay(
        'removed',
        quickChatCategoryForEnum(row.triggerQuickchat),
        row.triggerQuickchat,
        row.kitName,
      ),
    )}`,
  });
  postAudit({
    guildId,
    actorId: userId,
    actorTag: interaction.user.tag,
    action: 'kit.remove',
    target: String(id),
    details: `kit=${row.kitName} server=${row.serverId}`,
  });
  await interaction.update({
    embeds: [successEmbed(`Kit rule **#${id}** removed.`)],
    components: [],
  });
}

// ────────────────────── field helpers ──────────────────────

type Fields = {
  triggerQuickchat: string;
  kitName: string;
  cooldownMin: number;
  requiresLink: boolean;
  onRedeemSay: string | null;
  onCooldownSay: string | null;
  noticeChannel: NoticeChannel; // fixed default (no longer in modal)
};

/**
 * The modal exposes the two `say` templates as a single Paragraph
 * input with a 2-line convention. This helper splits the raw text
 * back into the two template strings.
 *
 *   Line 1 — on_redeem_say  (printed when a kit is delivered)
 *   Line 2 — on_cooldown_say (printed when the cooldown blocks)
 *
 * Operators are free to leave either line blank.
 */
function splitSayTemplates(raw: string): {
  onRedeemSay: string | null;
  onCooldownSay: string | null;
} {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { onRedeemSay: null, onCooldownSay: null };
  }
  const newline = raw.indexOf('\n');
  if (newline === -1) {
    // Only the redeem template was provided.
    return { onRedeemSay: trimmed, onCooldownSay: null };
  }
  const redeem = raw.slice(0, newline).trim();
  const cooldown = raw.slice(newline + 1).trim();
  return {
    onRedeemSay: redeem.length === 0 ? null : redeem,
    onCooldownSay: cooldown.length === 0 ? null : cooldown,
  };
}

function readFields(
  interaction: ModalSubmitInteraction,
  triggerQuickchat: string,
): Fields {
  const kitName = interaction.fields.getTextInputValue('kit_name').trim();
  const cooldownMinStr = interaction.fields
    .getTextInputValue('cooldown_min')
    .trim();
  const cooldownMin = Number(cooldownMinStr);
  const requiresLinkStr = interaction.fields
    .getTextInputValue('requires_link')
    .trim()
    .toLowerCase();
  const requiresLink = requiresLinkStr === 'yes';
  const sayTemplatesRaw = interaction.fields.getTextInputValue('say_templates');
  const { onRedeemSay, onCooldownSay } = splitSayTemplates(sayTemplatesRaw);

  return {
    triggerQuickchat,
    kitName,
    cooldownMin,
    requiresLink,
    onRedeemSay,
    onCooldownSay,
    noticeChannel: 'LOCAL',
  };
}

function validate(fields: Fields): string[] {
  const errors: string[] = [];
  // trigger_quickchat is validated at slash-command time and again
  // when the modal payload is parsed, so we just require it here.
  if (!fields.triggerQuickchat) {
    errors.push('`trigger_quickchat` is required.');
  }
  if (!fields.kitName || fields.kitName.length === 0) {
    errors.push('`kit_name` is required.');
  } else if (fields.kitName.length > KIT_NAME_MAX) {
    errors.push(`\`kit_name\` must be at most ${KIT_NAME_MAX} chars.`);
  }
  if (
    !Number.isFinite(fields.cooldownMin) ||
    fields.cooldownMin < MIN_COOLDOWN_MIN ||
    fields.cooldownMin > MAX_COOLDOWN_MIN
  ) {
    errors.push(
      `\`cooldown_min\` must be between ${MIN_COOLDOWN_MIN} and ${MAX_COOLDOWN_MIN}.`,
    );
  }
  if (fields.onRedeemSay && fields.onRedeemSay.length > SAY_MAX) {
    errors.push(`\`on_redeem_say\` must be at most ${SAY_MAX} chars.`);
  }
  if (fields.onCooldownSay && fields.onCooldownSay.length > SAY_MAX) {
    errors.push(`\`on_cooldown_say\` must be at most ${SAY_MAX} chars.`);
  }
  return errors;
}

export const SAY_FALLBACKS = {
  redeem: SAY_FALLBACK_REDEEM,
  cooldown: SAY_FALLBACK_COOLDOWN,
} as const;

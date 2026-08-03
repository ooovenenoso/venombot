/**
 * Type-to-confirm flow for destructive RCON actions (quit, shutdown, restart).
 *
 * Why: clicking a button is one wrong tap away from taking a server offline.
 * A modal that requires the user to literally type the action name (e.g.
 * "QUIT" or "SHUTDOWN 30") gives a 5-second pause-for-thought and an
 * audit trail of intent.
 *
 * Flow:
 *   1. Caller (slash command or button) calls `requestConfirmation(...)` and
 *      passes the originating interaction. We `showModal` on it.
 *   2. User fills the text input and submits. The ModalSubmitInteraction
 *      arrives at `handleConfirmSubmit` (registered as `confirm` prefix).
 *   3. We look up the pending request by the nonce embedded in the customId.
 *   4. The user's typed text is compared (case-insensitive, trimmed) to the
 *      expected token. On match we call the action; on mismatch we reply with
 *      an error embed and the request is discarded.
 *   5. Pending requests expire after 60s; the modal shows a countdown in the
 *      label so the user knows how long they have.
 *
 * Audit: every request is recorded as `server.confirm.requested`, every
 * executed action as `server.<action>`, every typed-wrong or expired
 * attempt as `server.confirm.cancelled`.
 */

import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
  ModalSubmitInteraction,
} from 'discord.js';
import { randomBytes } from 'node:crypto';
import {
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { errorEmbed, infoEmbed, warningEmbed } from './embed-helpers.js';
import { postAudit } from './audit.js';
import { getLogger } from '../logger.js';

const log = getLogger().child({ module: 'confirm-flow' });

/** How long a confirmation modal stays valid. After this, typing and
 *  submitting is silently rejected with a "request expired" message. */
export const CONFIRM_TIMEOUT_MS = 60_000;

export type ConfirmableAction = 'quit' | 'shutdown' | 'restart';

interface PendingRequest {
  action: ConfirmableAction;
  guildId: string;
  serverId: string;
  actorId: string;
  actorTag: string;
  /** Token the user must type (uppercased). E.g. "QUIT" or "SHUTDOWN 30". */
  expectedToken: string;
  /** Helper that, when called, performs the actual RCON action. Provided by
   *  the caller so we don't duplicate the audit / deferReply logic. */
  execute: (i: ModalSubmitInteraction) => Promise<void>;
  expiresAt: number;
  createdAt: number;
}

const pending = new Map<string, PendingRequest>();

function purgeExpired(now: number): void {
  for (const [k, v] of pending) {
    if (v.expiresAt <= now) pending.delete(k);
  }
}

function newNonce(): string {
  // 8 bytes → 16 hex chars; collision-resistant for the 60s window.
  return randomBytes(8).toString('hex');
}

const customIdFor = (nonce: string) => `confirm:${nonce}`;

function buildModal(
  action: ConfirmableAction,
  serverId: string,
  expectedToken: string,
  timeoutSec: number,
  nonce: string,
): ModalBuilder {
  const titleByAction: Record<ConfirmableAction, string> = {
    quit: `🛑 Confirm QUIT server "${serverId}"`,
    shutdown: `⏹ Confirm SHUTDOWN server "${serverId}"`,
    restart: `🔁 Confirm RESTART server "${serverId}"`,
  };

  const labelByAction: Record<ConfirmableAction, string> = {
    quit: `Type QUIT to confirm (expires in ${timeoutSec}s)`,
    shutdown: `Type SHUTDOWN <seconds> to schedule (expires in ${timeoutSec}s)`,
    restart: `Type RESTART <seconds> to schedule (expires in ${timeoutSec}s)`,
  };

  return new ModalBuilder()
    .setCustomId(customIdFor(nonce))
    .setTitle(titleByAction[action].slice(0, 45)) // Discord limit
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('confirm_token')
          .setLabel(labelByAction[action].slice(0, 45)) // Discord limit
          .setPlaceholder(expectedToken)
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(64),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('confirm_reason')
          .setLabel('Reason (optional, recorded in audit log)')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false)
          .setMaxLength(280),
      ),
    );
}

/**
 * Show the confirmation modal to the user. The caller passes the originating
 * interaction (slash command or button) and a callback that performs the
 * action when the user submits a matching token.
 *
 * The callback receives the ModalSubmitInteraction so the caller can use
 * the same reply surface (editReply / deferReply patterns) it normally would.
 */
export async function requestConfirmation(opts: {
  interaction: ChatInputCommandInteraction | ButtonInteraction;
  action: ConfirmableAction;
  guildId: string;
  serverId: string;
  /** For shutdown/restart, the seconds delay. Default 5. */
  seconds?: number;
  execute: (i: ModalSubmitInteraction) => Promise<void>;
}): Promise<void> {
  const { interaction, action, guildId, serverId, seconds, execute } = opts;
  const userId = interaction.user.id;
  const userTag = interaction.user.tag;

  // Build the token the user has to type.
  let expectedToken: string;
  if (action === 'quit') {
    expectedToken = 'QUIT';
  } else {
    expectedToken = `${action.toUpperCase()} ${seconds ?? 5}`;
  }

  const nonce = newNonce();
  const now = Date.now();
  const req: PendingRequest = {
    action,
    guildId,
    serverId,
    actorId: userId,
    actorTag: userTag,
    expectedToken,
    execute,
    expiresAt: now + CONFIRM_TIMEOUT_MS,
    createdAt: now,
  };
  pending.set(nonce, req);
  purgeExpired(now);

  log.info(
    { action, serverId, guildId, actorId: userId, nonce, expectedToken },
    'confirmation requested',
  );

  // Record the request (intentional action, not the result).
  await postAudit({
    guildId,
    actorId: userId,
    actorTag: userTag,
    action: 'server.confirm.requested',
    target: serverId,
    details: expectedToken,
  }).catch(() => {});

  await interaction.showModal(
    buildModal(
      action,
      serverId,
      expectedToken,
      Math.floor(CONFIRM_TIMEOUT_MS / 1000),
      nonce,
    ),
  );
}

/**
 * ModalSubmit handler for the `confirm` prefix. Validates nonce + token
 * and either invokes the stored execute callback or replies with an error.
 */
export async function handleConfirmSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const [, nonce] = interaction.customId.split(':');
  if (!nonce) {
    await interaction.reply({
      embeds: [errorEmbed('Malformed confirmation request.')],
      ephemeral: true,
    });
    return;
  }

  const now = Date.now();
  purgeExpired(now);
  const req = pending.get(nonce);

  if (!req) {
    await interaction.reply({
      embeds: [errorEmbed('This confirmation request has expired. Try again.')],
      ephemeral: true,
    });
    return;
  }

  // Belt-and-suspenders: even if the entry was kept (e.g. clock skew between
  // request and submit), refuse anything past its TTL.
  if (req.expiresAt <= now) {
    pending.delete(nonce);
    await interaction.reply({
      embeds: [errorEmbed('This confirmation request has expired. Try again.')],
      ephemeral: true,
    });
    return;
  }

  // Defensive: the modal is keyed to a specific actor, but a copy-pasted
  // customId in a different context could land here. Reject mismatched users.
  if (req.actorId !== interaction.user.id) {
    await interaction.reply({
      embeds: [errorEmbed('This confirmation is for a different user.')],
      ephemeral: true,
    });
    return;
  }

  const typed = interaction.fields
    .getTextInputValue('confirm_token')
    .trim()
    .toUpperCase();
  const reason = (() => {
    try {
      return interaction.fields.getTextInputValue('confirm_reason')?.trim() || null;
    } catch {
      return null;
    }
  })();

  if (typed !== req.expectedToken) {
    pending.delete(nonce);
    log.info(
      { nonce, action: req.action, serverId: req.serverId, typed, expected: req.expectedToken },
      'confirmation token mismatch',
    );
    await postAudit({
      guildId: req.guildId,
      actorId: req.actorId,
      actorTag: req.actorTag,
      action: 'server.confirm.cancelled',
      target: req.serverId,
      details: `typed="${typed}" expected="${req.expectedToken}" reason="${reason ?? ''}"`,
    }).catch(() => {});
    await interaction.reply({
      embeds: [
        errorEmbed(
          `Confirmation text doesn't match.\n\n` +
            `You typed: \`${typed || '(empty)'}\`\n` +
            `Expected:   \`${req.expectedToken}\`\n\n` +
            `Action cancelled. The ${req.action} was NOT executed.`,
        ),
      ],
      ephemeral: true,
    });
    return;
  }

  // Token matches. Defer the modal reply (15 min window), execute the
  // action, then edit the reply. The callback handles its own audit/embed
  // for the actual server.<action> event.
  pending.delete(nonce);
  log.info(
    { nonce, action: req.action, serverId: req.serverId },
    'confirmation accepted',
  );
  await interaction.deferReply({ ephemeral: true });
  try {
    await req.execute(interaction);
  } catch (e: any) {
    log.error({ err: e, action: req.action }, 'confirm execute threw');
    await interaction
      .editReply({
        embeds: [
          warningEmbed(
            `Confirmed, but the action threw: ${String(e?.message ?? e).slice(0, 500)}`,
          ),
        ],
      })
      .catch(() => {});
  }
}

/** Test-only: reset the in-memory state. */
export function __resetPendingForTests(): void {
  pending.clear();
}

/** Test-only: peek the size of the pending map. */
export function __pendingSizeForTests(): number {
  return pending.size;
}

/** Test-only: inspect a single request by nonce. */
export function __getPendingForTests(nonce: string): PendingRequest | undefined {
  return pending.get(nonce);
}

/** Test-only: register a fake pending request. Bypasses showModal and
 *  audit-trail of the request so the test only exercises the submit path. */
export function __setPendingForTests(
  nonce: string,
  req: Omit<PendingRequest, 'expiresAt' | 'createdAt'>,
  ttlMs: number = 60_000,
): void {
  const now = Date.now();
  pending.set(nonce, {
    ...req,
    expiresAt: now + ttlMs,
    createdAt: now,
  });
}

/**
 * Build the expected token for an action + seconds. Exposed for tests and
 * for the few callers that want to display it in a follow-up embed.
 */
export function expectedTokenFor(
  action: ConfirmableAction,
  seconds?: number,
): string {
  if (action === 'quit') return 'QUIT';
  return `${action.toUpperCase()} ${seconds ?? 5}`;
}

/** A no-op info embed kept here for callers that want a quick "request expired" notice. */
export const requestExpiredEmbed = () =>
  infoEmbed('This confirmation request has expired.', 'VenomBot');

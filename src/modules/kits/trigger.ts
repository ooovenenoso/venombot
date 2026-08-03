/**
 * Trigger handler for the kits module.
 *
 * Subscribes to `RCEEvent.QuickChat` and routes each event through
 * the kit rules defined per (guild, server). The flow is:
 *
 *   Player emits a quickchat in-game
 *       ↓
 *   RCEBridge emits RCEEvent.QuickChat with:
 *     { type: QuickChatChannel, message: QuickChat, player: { ign, … } }
 *       ↓
 *   this.handleQuickChatEvent() resolves
 *     - Which (guild, server) the event belongs to (via context
 *       passed by the wire, see ctx.guildId + ctx.serverId)
 *     - Whether a kit rule for this trigger exists and is enabled
 *     - Whether the player has a linked account (if requires_link)
 *     - Whether the cooldown has elapsed since their last delivery
 *       ↓
 *   Enqueues `kit givetoplayer <kit_name> <player>` (control stream)
 *   and `say <on_redeem_say>` (chat stream) via command-queue.
 */
import type { Logger } from 'pino';
import {
  getKitRuleByTrigger,
  getLastRedemptionForPlayer,
  recordKitRedemption,
  type KitRuleRow,
} from '../../db/repositories/kits.js';
import { getLinkedAccountByIngameName } from '../account-link/repository.js';
import { escapeQuotes } from '../../discord/escape.js';
import { enqueueCommand } from '../command-queue.js';
import {
  quickChatEnumFromWireMessage,
  type QuickChatChannel,
} from './quickchat-catalog.js';
import { SAY_FALLBACKS, buildKitCooldownSay } from './form.js';
import { shouldSendCooldownAnnouncement } from './spam-guard.js';

export type QuickChatEvent = {
  /** "TEAM" | "SERVER" | "LOCAL" */
  type: QuickChatChannel;
  /** The enum name as captured from `[CHAT X] ENUM : msg`. */
  message: string;
  /** Only field rce.js exposes on the player. */
  player: { ign: string };
  /** Optional context, populated by the bridge for multi-server setups. */
  serverIdentifier?: string;
  /** Wall-clock ms epoch of the event arrival. */
  receivedAt: number;
};

export type TriggerContext = {
  guildId: string;
  serverId: string;
  log?: Logger;
  now?: () => number;
};

/** Whitelisted event signature returned from `evaluateEvent`. */
export type TriggerOutcome =
  | { kind: 'no_rule' }
  | { kind: 'unlinked'; rule: KitRuleRow }
  | { kind: 'cooldown'; rule: KitRuleRow; remainingMin: number }
  | { kind: 'redeemed'; rule: KitRuleRow; playerIgn: string }
  | { kind: 'disabled'; rule: KitRuleRow };

/**
 * Pure evaluation: takes a trigger event plus the (guild, server)
 * context and decides what to do. Doesn't talk to the network or
 * enqueue anything; returns a `TriggerOutcome` that callers
 * translate. The test suite drives this.
 */
export function evaluateEvent(
  event: QuickChatEvent,
  ctx: TriggerContext,
): TriggerOutcome {
  const rule = getKitRuleByTrigger(
    ctx.guildId,
    ctx.serverId,
    quickChatEnumFromWireMessage(event.message),
  );
  if (!rule) return { kind: 'no_rule' };
  if (!rule.enabled) return { kind: 'disabled', rule };

  if (rule.requiresLink) {
    const linked = getLinkedAccountByIngameName(
      ctx.guildId,
      ctx.serverId,
      event.player.ign,
    );
    if (!linked) {
      return { kind: 'unlinked', rule };
    }
  }

  const now = (ctx.now ?? Date.now)();
  const last = getLastRedemptionForPlayer(rule.id, event.player.ign);
  if (last !== null) {
    const elapsedMin = (now - last.redeemedAt) / 60_000;
    if (elapsedMin < rule.cooldownMin) {
      return {
        kind: 'cooldown',
        rule,
        remainingMin: Math.ceil(rule.cooldownMin - elapsedMin),
      };
    }
  }

  recordKitRedemption(
    rule.id,
    ctx.guildId,
    ctx.serverId,
    event.player.ign,
    now,
  );
  return { kind: 'redeemed', rule, playerIgn: event.player.ign };
}

/**
 * Side-effecting path: evaluates and enqueues the corresponding
 * RCE commands. Wired to RCEEvent.QuickChat by the module's
 * `register()`.
 *
 * The `{player}`, `{kit}`, `{remaining}`, `{remaining_min}`, and
 * `{cooldown_min}` placeholders in the admin's notice templates
 * are replaced here before the command hits the queue.
 */
export function handleQuickChatEvent(
  event: QuickChatEvent,
  ctx: TriggerContext,
): TriggerOutcome {
  const log = ctx.log;
  const outcome = evaluateEvent(event, ctx);
  switch (outcome.kind) {
    case 'no_rule':
    case 'disabled':
      return outcome;
    case 'unlinked': {
      // Phrased as the player already exists in our context, so
      // we don't need their ign in the template.
      enqueueCommand({
        guildId: ctx.guildId,
        serverId: ctx.serverId,
        cmd: `say ${event.player.ign}, you need to link your account first. Use /link.`,
      });
      log?.info(
        { rule: outcome.rule.id, player: event.player.ign },
        'kits trigger: unlinked player',
      );
      return outcome;
    }
    case 'cooldown': {
      const fallback = SAY_FALLBACKS.cooldown;
      const onCooldown = outcome.rule.onCooldownSay ?? fallback;
      const enriched = onCooldown
        .replaceAll('{remaining}', String(outcome.remainingMin))
        .replaceAll('{remaining_min}', String(outcome.remainingMin))
        .replaceAll('{cooldown_min}', String(outcome.rule.cooldownMin))
        .replaceAll('{player}', event.player.ign)
        .replaceAll('{kit}', outcome.rule.kitName);
      // If the operator left the field blank, fall back to our
      // colored, player-named default so the player always sees
      // they were recognised.
      const text = onCooldown === fallback
        ? buildKitCooldownSay({
            player: event.player.ign,
            kit: outcome.rule.kitName,
            remaining: outcome.remainingMin,
          })
        : enriched;
      const now = (ctx.now ?? Date.now)();
      // Throttle the public cooldown announcement to once per minute
      // per player. We always run the trigger logic (so the rule's
      // decision is logged) but we don't spam chat.
      const canAnnounce = shouldSendCooldownAnnouncement(event.player.ign, now);
      log?.info(
        {
          rule: outcome.rule.id,
          player: event.player.ign,
          remainingMin: outcome.remainingMin,
          announce: canAnnounce,
        },
        'kits trigger: cooldown active',
      );
      if (!canAnnounce) return outcome;
      enqueueCommand({
        guildId: ctx.guildId,
        serverId: ctx.serverId,
        cmd: `say ${escapeQuotes(text)}`,
      });
      return outcome;
    }
    case 'redeemed': {
      enqueueCommand({
        guildId: ctx.guildId,
        serverId: ctx.serverId,
        cmd: `kit givetoplayer "${outcome.rule.kitName}" "${escapeQuotes(
          outcome.playerIgn,
        )}"`,
      });
      if (outcome.rule.onRedeemSay) {
        const enriched = outcome.rule.onRedeemSay
          .replaceAll('{player}', outcome.playerIgn)
          .replaceAll('{kit}', outcome.rule.kitName)
          .replaceAll('{cooldown_min}', String(outcome.rule.cooldownMin));
        enqueueCommand({
          guildId: ctx.guildId,
          serverId: ctx.serverId,
          cmd: `say ${escapeQuotes(enriched)}`,
        });
      }
      log?.info(
        {
          rule: outcome.rule.id,
          player: outcome.playerIgn,
          kit: outcome.rule.kitName,
        },
        'kits trigger: delivered kit',
      );
      return outcome;
    }
  }
}

/**
 * Wire-level bridge: when RCEBridge emits a QuickChat with
 * `serverIdentifier = <guild>:<server>`, route it through the
 * kits trigger. Live `wireRceEventBridge` decorates the event
 * with `serverIdentifier`.
 */
export function wireKitsTrigger(
  ctx: TriggerContext & {
    rce: {
      on: (
        event: string,
        handler: (e: unknown) => void,
      ) => void;
    };
  },
): void {
  ctx.rce.on('quickChat', (event) => {
    const e = event as QuickChatEvent;
    const identifier = e.serverIdentifier ?? '';
    const parts = identifier.split(':');
    if (parts.length !== 2) return;
    const [guildId, serverId] = parts;
    if (guildId !== ctx.guildId || serverId !== ctx.serverId) return;
    handleQuickChatEvent(e, ctx);
  });
}

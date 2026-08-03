import { getDatabase } from '../connection.js';
import {
  getAgentConfig,
  getAgentProposal,
  updateAgentProposal,
  updateAgentSession,
  logAgentEvent,
  type AgentProposal,
} from './agent-support.js';
import { adjustBalanceInTransaction } from './economy.js';

export type EconomyProposalPaymentResult =
  | { kind: 'paid'; proposal: AgentProposal; balanceAfter: number; charged: number }
  | { kind: 'already_paid'; proposal: AgentProposal; balanceAfter: number }
  | { kind: 'not_found' }
  | { kind: 'wrong_owner' }
  | { kind: 'wrong_payment_method' }
  | { kind: 'not_pending'; status: string }
  | { kind: 'expired' }
  | { kind: 'account_not_linked' }
  | { kind: 'insufficient_balance'; required: number; available: number }
  | { kind: 'rate_limited'; retryAfterSeconds: number }
  | { kind: 'daily_cap_exceeded'; spent: number; cap: number; required: number };

/** Sum of Credits the user has spent on Economy-paid proposals in the last 24h, scoped to (guild, server, user). */
export function sumEconomyCreditsSpentToday(g: string, s: string, did: string, now: Date = new Date()): number {
  const sinceIso = new Date(now.getTime() - 86_400_000).toISOString();
  const row = getDatabase()
    .prepare(
      `SELECT COALESCE(SUM(credits_total), 0) AS total FROM agentsupport_proposals
        WHERE guild_id=? AND server_id=? AND user_id=?
          AND payment_method='economy'
          AND status IN ('paid','fulfilled','refunded')
          AND paid_at IS NOT NULL
          AND paid_at >= ?`,
    )
    .get(g, s, did, sinceIso) as { total: number };
  return Number(row.total ?? 0);
}

/** Returns the paid_at of the user's most recent Economy-paid proposal (or null). */
export function getLastEconomyPaymentAt(g: string, did: string, now: Date = new Date()): string | null {
  const row = getDatabase()
    .prepare(
      `SELECT paid_at FROM agentsupport_proposals
        WHERE guild_id=? AND user_id=? AND payment_method='economy'
          AND status IN ('paid','fulfilled')
          AND paid_at IS NOT NULL
        ORDER BY paid_at DESC LIMIT 1`,
    )
    .get(g, did) as { paid_at: string | null } | undefined;
  return row?.paid_at ?? null;
}

export function listPaidProposalsWithoutFulfillments(limit = 25): AgentProposal[] {
  const rows = getDatabase()
    .prepare(
      `SELECT p.* FROM agentsupport_proposals p
        LEFT JOIN agentsupport_fulfillments f ON f.proposal_id = p.id
        WHERE p.status IN ('paid','fulfilled')
          AND p.payment_method='economy'
          AND p.economy_ledger_id IS NOT NULL
        GROUP BY p.id
        HAVING COUNT(f.id)=0
        ORDER BY p.paid_at ASC, p.created_at ASC
        LIMIT ?`,
    )
    .all(limit) as any[];
  return rows.map((r) => ({
    id: String(r.id),
    sessionId: String(r.session_id),
    guildId: String(r.guild_id),
    serverId: String(r.server_id),
    userId: String(r.user_id),
    ign: String(r.ign),
    status: String(r.status) as AgentProposal['status'],
    deliveryMode: String(r.delivery_mode) as AgentProposal['deliveryMode'],
    subtotalCents: Number(r.subtotal_cents ?? 0),
    feesCents: Number(r.fees_cents ?? 0),
    taxCents: Number(r.tax_cents ?? 0),
    discountCents: Number(r.discount_cents ?? 0),
    totalCents: Number(r.total_cents ?? 0),
    currency: String(r.currency ?? 'USD'),
    summary: String(r.summary ?? ''),
    kitName: r.kit_name ?? null,
    itemLines: JSON.parse(String(r.item_lines_json ?? '[]')),
    entityLines: JSON.parse(String(r.entity_lines_json ?? '[]')),
    model: r.model ?? null,
    modelResponse: r.model_response_json ? JSON.parse(String(r.model_response_json)) : null,
    stripePaymentIntentId: r.stripe_payment_intent_id ?? null,
    stripeCheckoutSessionId: r.stripe_checkout_session_id ?? null,
    stripeCheckoutUrl: r.stripe_checkout_url ?? null,
    stripeStatus: r.stripe_status ?? null,
    stripeAccountLabel: r.stripe_account_label ?? null,
    paymentMethod: r.payment_method === 'stripe' ? 'stripe' : 'economy',
    creditsTotal: r.credits_total == null ? null : Number(r.credits_total),
    economyLedgerId: r.economy_ledger_id == null ? null : Number(r.economy_ledger_id),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    expiresAt: String(r.expires_at),
    paidAt: r.paid_at ?? null,
    fulfilledAt: r.fulfilled_at ?? null,
    cancelledAt: r.cancelled_at ?? null,
  }));
}

export function payProposalWithCredits(input: {
  userId: string;
  proposalId: string;
  guildId?: string;
  now?: Date;
}): EconomyProposalPaymentResult {
  const db = getDatabase();
  return db.transaction((): EconomyProposalPaymentResult => {
    const proposal = getAgentProposal(input.proposalId);
    if (!proposal) return { kind: 'not_found' };
    if (input.guildId && proposal.guildId !== input.guildId) return { kind: 'not_found' };
    if (proposal.userId !== input.userId) return { kind: 'wrong_owner' };
    if (proposal.paymentMethod !== 'economy') return { kind: 'wrong_payment_method' };

    const paymentKey = `agentsupport-credit-payment:${proposal.id}`;
    const prior = db.prepare(
      'SELECT id,balance_after FROM economy_ledger WHERE idempotency_key=?',
    ).get(paymentKey) as { id: number; balance_after: number } | undefined;
    if (prior) {
      if (!['paid', 'fulfilled', 'refunded'].includes(proposal.status)) {
        throw new Error('economy_payment_state_mismatch');
      }
      return {
        kind: 'already_paid',
        proposal,
        balanceAfter: Number(prior.balance_after),
      };
    }

    if (proposal.status !== 'pending_payment') return { kind: 'not_pending', status: proposal.status };
    const expiresAt = Date.parse(proposal.expiresAt);
    const now = input.now ?? new Date();
    if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) return { kind: 'expired' };
    if (!Number.isSafeInteger(proposal.creditsTotal) || Number(proposal.creditsTotal) < 0) {
      throw new Error('invalid_credits_total');
    }
    const required = Number(proposal.creditsTotal);
    if (required === 0) {
      throw new Error('invalid_credits_total');
    }

    // Anti-farming: per-guild cooldown between Economy-paid proposals and a
    // 24h spending cap. Both checks honour the operator's configured values
    // (0 disables each check). They run inside the same transaction as the
    // debit so a racing payment cannot bypass the limits.
    const cfg = getAgentConfig(proposal.guildId, proposal.serverId);
    if (cfg.economyMinSecondsBetweenPayments > 0) {
      const lastPaidAt = getLastEconomyPaymentAt(proposal.guildId, proposal.userId, now);
      if (lastPaidAt) {
        const elapsedMs = now.getTime() - Date.parse(lastPaidAt);
        const remainingMs = cfg.economyMinSecondsBetweenPayments * 1000 - elapsedMs;
        if (remainingMs > 0) {
          return { kind: 'rate_limited', retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)) };
        }
      }
    }
    if (cfg.economyDailySpendCapCredits > 0) {
      const spent = sumEconomyCreditsSpentToday(proposal.guildId, proposal.serverId, proposal.userId, now);
      if (spent + required > cfg.economyDailySpendCapCredits) {
        return { kind: 'daily_cap_exceeded', spent, cap: cfg.economyDailySpendCapCredits, required };
      }
    }

    const linked = db.prepare(
      'SELECT ingame_name FROM linked_accounts WHERE guild_id=? AND server_id=? AND discord_id=?',
    ).get(proposal.guildId, proposal.serverId, proposal.userId) as { ingame_name: string } | undefined;
    if (!linked || linked.ingame_name.trim().toLowerCase() !== proposal.ign.trim().toLowerCase()) {
      return { kind: 'account_not_linked' };
    }

    const wallet = db.prepare(
      'SELECT balance FROM economy_wallets WHERE guild_id=? AND server_id=? AND discord_id=?',
    ).get(proposal.guildId, proposal.serverId, proposal.userId) as { balance: number } | undefined;
    const available = Number(wallet?.balance ?? 0);
    if (available < required) return { kind: 'insufficient_balance', required, available };

    const adjustment = adjustBalanceInTransaction(db, {
      guildId: proposal.guildId,
      serverId: proposal.serverId,
      discordId: proposal.userId,
      ingameName: linked.ingame_name,
      amount: -required,
      type: 'agentsupport_purchase',
      reason: `AgentSupport proposal ${proposal.id}`,
      key: paymentKey,
      referenceType: 'agentsupport_proposal',
      referenceId: proposal.id,
    });
    const paidAt = now.toISOString();
    const paid = updateAgentProposal(proposal.id, {
      status: 'paid',
      paidAt,
      economyLedgerId: adjustment.ledgerId,
    });
    updateAgentSession(proposal.sessionId, { state: 'paid' });
    logAgentEvent({
      proposalId: proposal.id,
      sessionId: proposal.sessionId,
      kind: 'economy_paid',
      payload: { charged: required, balanceAfter: adjustment.balanceAfter, ledgerId: adjustment.ledgerId },
    });
    return {
      kind: 'paid',
      proposal: paid,
      balanceAfter: adjustment.balanceAfter,
      charged: required,
    };
  })();
}

export type EconomyProposalRefundResult =
  | { kind: 'refunded'; proposal: AgentProposal; refunded: number; ledgerId: number; balanceAfter: number }
  | { kind: 'already_refunded'; proposal: AgentProposal; ledgerId: number }
  | { kind: 'not_found' }
  | { kind: 'wrong_payment_method' }
  | { kind: 'not_refundable'; status: string }
  | { kind: 'invalid_snapshot' };

export const REFUND_KEY = (proposalId: string) => `agentsupport-refund:${proposalId}`;

/**
 * Refund the Credits that were charged for an Economy-paid AgentSupport proposal.
 * Idempotent via `idempotency_key = agentsupport-refund:<proposal_id>`: a second call
 * returns `{ kind: 'already_refunded' }` instead of crediting the wallet twice.
 *
 * Atomic: the wallet credit, the ledger entry, the proposal status flip and the
 * fulfillment queue pause are all performed inside a single SQLite transaction,
 * so an interrupted process never produces a half-refunded state.
 */
export function refundProposalWithCredits(input: {
  proposalId: string;
  guildId?: string;
  actor?: string;
  now?: Date;
}): EconomyProposalRefundResult {
  const db = getDatabase();
  return db.transaction((): EconomyProposalRefundResult => {
    const proposal = getAgentProposal(input.proposalId);
    if (!proposal) return { kind: 'not_found' };
    if (input.guildId && proposal.guildId !== input.guildId) return { kind: 'not_found' };
    if (proposal.paymentMethod !== 'economy') return { kind: 'wrong_payment_method' };
    if (typeof proposal.creditsTotal !== 'number' || !Number.isSafeInteger(proposal.creditsTotal) || proposal.creditsTotal <= 0) {
      return { kind: 'invalid_snapshot' };
    }

    // Idempotency: check the ledger before any status/balance checks so that
    // a second call after a successful refund still returns `already_refunded`
    // instead of `not_refundable` (the proposal is now `refunded`).
    const key = REFUND_KEY(input.proposalId);
    const prior = db
      .prepare('SELECT id FROM economy_ledger WHERE idempotency_key=?')
      .get(key) as { id: number } | undefined;
    if (prior) {
      const fresh = getAgentProposal(input.proposalId)!;
      return { kind: 'already_refunded', proposal: fresh, ledgerId: Number(prior.id) };
    }

    if (!['paid', 'fulfilled', 'failed', 'cancelled'].includes(proposal.status)) {
      return { kind: 'not_refundable', status: proposal.status };
    }

    const adjustment = adjustBalanceInTransaction(db, {
      guildId: proposal.guildId,
      serverId: proposal.serverId,
      discordId: proposal.userId,
      ingameName: proposal.ign,
      amount: proposal.creditsTotal,
      type: 'agentsupport_refund',
      reason: `Refund proposal ${proposal.id}`,
      key,
      actor: input.actor ?? undefined,
      referenceType: 'agentsupport_proposal',
      referenceId: proposal.id,
    });

    db.prepare(`UPDATE agentsupport_proposals
        SET status='refunded', cancelled_at=COALESCE(cancelled_at, CURRENT_TIMESTAMP), updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status IN ('paid','fulfilled','failed','cancelled')`).run(proposal.id);
    db.prepare(`UPDATE agentsupport_fulfillments
        SET status='skipped', last_error='refund_in_progress', completed_at=CURRENT_TIMESTAMP
        WHERE proposal_id=? AND status='pending'`).run(proposal.id);

    const refundedProposal = getAgentProposal(proposal.id)!;
    logAgentEvent({
      proposalId: proposal.id,
      sessionId: proposal.sessionId,
      kind: 'economy_refunded',
      payload: {
        actor: input.actor ?? null,
        refunded: proposal.creditsTotal,
        ledgerId: adjustment.ledgerId,
        balanceAfter: adjustment.balanceAfter,
      },
    });
    return {
      kind: 'refunded',
      proposal: refundedProposal,
      refunded: proposal.creditsTotal,
      ledgerId: adjustment.ledgerId,
      balanceAfter: adjustment.balanceAfter,
    };
  })();
}

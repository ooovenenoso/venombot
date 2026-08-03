import { createHash, randomUUID } from 'node:crypto';
import { listBuilderKits } from '../../db/repositories/kit-builder.js';
import { listServers } from '../../db/repositories/servers.js';
import { RUST_ITEMS } from '../kit-builder/item-catalog.js';
import {
  AgentLine,
  AgentValidated,
  defaultRaidShortnames,
  validateAgentPlan,
} from './validator.js';
import { AGENT_SUPPORT_ENTITIES } from './entity-catalog.js';
import {
  AgentConfig,
  AgentFulfillment,
  AgentProposal,
  AgentSession,
  appendAgentMessage,
  createAgentProposal,
  createAgentSession,
  getActiveAgentSession,
  getAgentConfig,
  getAgentProposal,
  getAgentSession,
  getRevenueTotals,
  isAgentBlocked,
  listAgentMessages,
  listFulfillmentsForProposal,
  listProposalHistory,
  listAgentEvents,
  logAgentEvent,
  resetProposalFulfillments,
  recordAgentRateHit,
  updateAgentProposal,
  updateAgentSession,
} from '../../db/repositories/agent-support.js';
import { planAgentWithMiniMax } from './minimax-client.js';
import { parseAgentRequest } from './parser.js';
import { computeQuote, Quote } from './pricing.js';
import { quoteCredits } from './economy-pricing.js';
import { FulfillmentService } from './fulfillment.js';
import {
  EconomyProposalPaymentResult,
  payProposalWithCredits,
  refundProposalWithCredits,
} from '../../db/repositories/agent-support-economy.js';
import { getDatabase } from '../../db/connection.js';

export type AgentTurnResult =
  | { kind: 'disabled' }
  | { kind: 'blocked' }
  | { kind: 'session_created'; session: AgentSession }
  | { kind: 'clarify'; session: AgentSession; message: string }
  | { kind: 'proposal'; session: AgentSession; proposal: AgentProposal; validated: AgentValidated }
  | { kind: 'rejected'; session: AgentSession; code: string; reason: string }
  | { kind: 'rate_limited'; retryAfterSeconds: number };

export class AgentManager {
  private fulfillment: FulfillmentService | null = null;
  attachFulfillmentService(f: FulfillmentService): void {
    this.fulfillment = f;
  }
  fulfillmentReady(): boolean {
    return Boolean(this.fulfillment);
  }
  listFulfillments(guildId: string, proposalId: string): AgentFulfillment[] {
    const proposal = getAgentProposal(proposalId);
    if (!proposal || proposal.guildId !== guildId) return [];
    return listFulfillmentsForProposal(proposalId);
  }
  listHistory(filter: Parameters<typeof listProposalHistory>[0]) {
    return listProposalHistory(filter);
  }
  listEvents(guildId: string, proposalId: string) {
    const proposal = getAgentProposal(proposalId);
    if (!proposal || proposal.guildId !== guildId) return [];
    return listAgentEvents(proposalId, 100);
  }
  revenue(g: string, s?: string | null, sinceIso?: string | null) {
    return getRevenueTotals(g, s, sinceIso);
  }

  /** Mark a paid or fulfilled proposal as refunded and stop further fulfillment. */
  async refundProposal(guildId: string, proposalId: string, actorId: string): Promise<{ ok: true; proposal: AgentProposal; channel: 'stripe' | 'economy'; ledgerId?: number } | { ok: false; reason: string }> {
    const proposal = getAgentProposal(proposalId);
    if (!proposal || proposal.guildId !== guildId) return { ok: false, reason: 'not_found' };
    if (!['paid', 'fulfilled', 'failed'].includes(proposal.status)) return { ok: false, reason: `cannot_refund_${proposal.status}` };
    const db = getDatabase();
    const session = getAgentSession(proposal.sessionId);
    const claimed = db.transaction(() => {
      const running = db.prepare(`SELECT COUNT(*) AS count FROM agentsupport_fulfillments WHERE proposal_id=? AND status='running'`).get(proposal.id) as { count: number };
      if (running.count > 0) return false;
      const result = db.prepare(`UPDATE agentsupport_proposals SET status='cancelled', cancelled_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE id=? AND guild_id=? AND status=?`).run(proposal.id, guildId, proposal.status);
      if (result.changes !== 1) return false;
      db.prepare(`UPDATE agentsupport_fulfillments SET status='skipped', last_error='refund_in_progress', completed_at=CURRENT_TIMESTAMP WHERE proposal_id=? AND status='pending'`).run(proposal.id);
      updateAgentSession(proposal.sessionId, { state: 'cancelled' });
      return true;
    })();
    if (!claimed) return { ok: false, reason: 'fulfillment_in_progress_or_state_changed' };

    const restoreClaim = () => db.transaction(() => {
      updateAgentProposal(proposal.id, { status: proposal.status, cancelledAt: proposal.cancelledAt });
      db.prepare(`UPDATE agentsupport_fulfillments SET status='pending', last_error=NULL, completed_at=NULL, scheduled_for=CURRENT_TIMESTAMP WHERE proposal_id=? AND status='skipped' AND last_error='refund_in_progress'`).run(proposal.id);
      if (session) updateAgentSession(proposal.sessionId, { state: session.state });
    })();

    // AgentSupport only supports Economy refunds. Stripe proposals (if any
    // legacy ones pre-date this removal) cannot be refunded from here.
    if (proposal.paymentMethod !== 'economy') {
      restoreClaim();
      return { ok: false, reason: 'unsupported_payment_method' };
    }
    const result = refundProposalWithCredits({ guildId, proposalId: proposal.id, actor: actorId });
    if (result.kind === 'not_refundable' || result.kind === 'wrong_payment_method' || result.kind === 'not_found' || result.kind === 'invalid_snapshot') {
      restoreClaim();
      return { ok: false, reason: result.kind };
    }
    if (result.kind === 'already_refunded') {
      const existing = getAgentProposal(proposal.id);
      return existing
        ? { ok: true, proposal: existing, channel: 'economy', ledgerId: result.ledgerId }
        : { ok: false, reason: 'not_found' };
    }
    const next = getAgentProposal(proposal.id);
    if (!next) {
      restoreClaim();
      return { ok: false, reason: 'not_found' };
    }
    logAgentEvent({ proposalId: proposal.id, kind: 'refunded', payload: { channel: 'economy', actorId, ledgerId: result.ledgerId, refunded: result.refunded } });
    return { ok: true, proposal: next, channel: 'economy', ledgerId: result.ledgerId };
  }

  /** Force-retry a failed/partial fulfillment plan. Resets status of pending/running/failed steps and re-runs. */
  retryProposal(guildId: string, proposalId: string, actorId: string): { ok: true; reset: number } | { ok: false; reason: string } {
    const p = getAgentProposal(proposalId);
    if (!p || p.guildId !== guildId) return { ok: false, reason: 'not_found' };
    if (!['paid', 'failed'].includes(p.status)) return { ok: false, reason: `cannot_retry_${p.status}` };
    const running = getDatabase().prepare(`SELECT COUNT(*) AS count FROM agentsupport_fulfillments WHERE proposal_id=? AND status='running'`).get(proposalId) as { count: number };
    if (running.count > 0) return { ok: false, reason: 'fulfillment_in_progress' };
    const res = getDatabase().prepare(`UPDATE agentsupport_fulfillments SET status='pending', attempts=0, scheduled_for=CURRENT_TIMESTAMP, last_error=NULL, completed_at=NULL WHERE proposal_id=? AND status IN ('failed','pending')`).run(proposalId);
    updateAgentProposal(p.id, { status: 'paid' });
    logAgentEvent({ proposalId: p.id, kind: 'retried', payload: { actorId, reset: res.changes } });
    return { ok: true, reset: res.changes };
  }

  /**
   * Cancel an unpaid proposal. Distinct from refundProposal() (which only works after
   * the user has already paid). Cancels the proposal and its session, audits the
   * cancellation, and leaves the Stripe checkout session untouched (Stripe will naturally
   * expire it on its side or the operator can clean it up via the existing overdue sweep).
   */
  cancelProposal(proposalId: string, actorId: string): { ok: true; proposal: AgentProposal } | { ok: false; reason: string } {
    const p = getAgentProposal(proposalId);
    if (!p) return { ok: false, reason: 'not_found' };
    if (!['pending_payment'].includes(p.status)) {
      return { ok: false, reason: `cannot_cancel_${p.status}` };
    }
    resetProposalFulfillments(p.id);
    const next = updateAgentProposal(p.id, { status: 'cancelled', cancelledAt: new Date().toISOString() });
    updateAgentSession(p.sessionId, { state: 'cancelled' });
    logAgentEvent({ proposalId: p.id, kind: 'cancelled', payload: { actorId, source: 'user_button' } });
    return { ok: true, proposal: next };
  }

  /** Map of `${guildId}:${userId}:windowStart` -> message count, in-memory rate limiter. */
  private rate = new Map<string, { count: number; resetAt: number }>();

  /** Re-usable PlayerList helpers set by the RCE bridge listeners in `index.ts`. */
  private scope = new Map<string, Map<string, string>>();
  private guildPlayers(scopeKey: string): Map<string, string> {
    let m = this.scope.get(scopeKey);
    if (!m) {
      m = new Map();
      this.scope.set(scopeKey, m);
    }
    return m;
  }
  playerOnline(g: string, s: string, p: string): void {
    this.guildPlayers(`${g}:${s}`).set(p.toLowerCase(), p);
  }
  playerOffline(g: string, s: string, p: string): void {
    this.guildPlayers(`${g}:${s}`).delete(p.toLowerCase());
  }
  isOnline(g: string, s: string, p: string): boolean {
    return this.guildPlayers(`${g}:${s}`).has(p.toLowerCase());
  }
  private onlinePlayers(g: string, s: string): string[] {
    return [...this.guildPlayers(`${g}:${s}`).values()];
  }

  isBlocked(g: string, userId: string): boolean {
    return isAgentBlocked(g, userId);
  }

  /** Read-only config + active session summary. */
  status(g: string, s: string, userId: string): { config: AgentConfig; activeSession: AgentSession | null } {
    return { config: getAgentConfig(g, s), activeSession: getActiveAgentSession(g, s, userId) };
  }

  /**
   * Resolve the active server id for a user in a guild, in order of preference:
   *   1. The explicit `preferredServerId` if it matches a real session/proposal.
   *   2. The server of the user's most recent active session across all servers (one SQL hit).
   *   3. The server of the user's most recent proposal (any state).
   *   4. The first server configured for the guild (single-server fallback).
   *   5. Empty string (caller decides what to do).
   */
  resolveServerIdForUser(g: string, userId: string, preferredServerId?: string | null): string {
    if (preferredServerId) return preferredServerId;
    // (2) Look at any server in the guild with an active session for this user. Single query.
    const activeRow = getDatabase()
      .prepare(`SELECT server_id FROM agentsupport_sessions WHERE guild_id=? AND user_id=? AND state IN ('collecting','proposed','awaiting_payment') ORDER BY updated_at DESC, created_at DESC LIMIT 1`)
      .get(g, userId) as { server_id: string } | undefined;
    if (activeRow?.server_id) return activeRow.server_id;
    // (3) Fall back to the server of the most recent proposal.
    const recent = getDatabase()
      .prepare(`SELECT server_id FROM agentsupport_proposals WHERE guild_id=? AND user_id=? ORDER BY created_at DESC LIMIT 1`)
      .get(g, userId) as { server_id: string } | undefined;
    if (recent?.server_id) return recent.server_id;
    // (4) Single-server guild fallback.
    const servers = listServers(g).map((s) => s.id);
    if (servers.length === 1) return servers[0];
    return '';
  }

  /** Mark a session cancelled. */
  cancelSession(sessionId: string): AgentSession | null {
    const cur = getAgentSession(sessionId);
    if (!cur) return null;
    return updateAgentSession(sessionId, { state: 'cancelled', closedAt: new Date().toISOString() });
  }

  /** Quick read-only preview used by `/agentsupport-admin dry-run` and `/agentsupport help`. */
  preview(g: string, s: string, userId: string, text: string): { parsed: string | null; config: AgentConfig } {
    const cfg = getAgentConfig(g, s);
    const parsed = parseAgentRequest(text);
    return { parsed, config: cfg };
  }

  /** Start a brand new session (state=collecting). Idempotent: if an active session exists, return it. */
  startSession(g: string, s: string, userId: string, ign: string): { session: AgentSession; created: boolean } {
    const cfg = getAgentConfig(g, s);
    if (!cfg.enabled) throw new Error('AgentSupport is disabled on this server.');
    const active = getActiveAgentSession(g, s, userId);
    if (active) return { session: active, created: false };
    const id = `ags_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
    const session = createAgentSession({ id, guildId: g, serverId: s, userId, ign, windowMinutes: cfg.conversationWindowMinutes });
    return { session, created: true };
  }

  /** Apply a user turn (already parsed to `request`) to the session; returns the result. */
  async sendUserTurn(g: string, s: string, userId: string, ign: string, request: string): Promise<AgentTurnResult> {
    const cfg = getAgentConfig(g, s);
    if (!cfg.enabled) return { kind: 'disabled' };
    if (this.isBlocked(g, userId)) return { kind: 'blocked' };

    const gate = this.rateGate(g, userId);
    if (!gate.ok) return { kind: 'rate_limited', retryAfterSeconds: gate.retryAfter };

    // Issue 3: if the user already has a session that reached a terminal-ish state (proposed /
    // awaiting_payment / paid / fulfilled), don't reuse it: open a fresh session instead. Otherwise
    // we'd append the new turn to a session that's already serving a proposal, and the LLM
    // would see the old cart context mixed with the new request. The previous comment claimed
    // "Done above already" but nothing in startSession() did the rotation.
    const existing = getActiveAgentSession(g, s, userId);
    if (existing && (existing.state === 'proposed' || existing.state === 'awaiting_payment' || existing.state === 'paid' || existing.state === 'fulfilled')) {
      // Close the old session without raising the "cancelled" event; the proposal it produced
      // is still valid for the user to checkout or pay. We only retire the *chat*.
      updateAgentSession(existing.id, { state: 'closed', closedAt: new Date().toISOString() });
      logAgentEvent({ sessionId: existing.id, kind: 'chat_rotated', payload: { previousState: existing.state } });
    }
    const { session, created } = this.startSession(g, s, userId, ign);

    appendAgentMessage({ sessionId: session.id, role: 'user', content: request });
    const refreshed = updateAgentSession(session.id, {
      messageCount: session.messageCount + 1,
      lastMessageAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + cfg.conversationWindowMinutes * 60_000).toISOString(),
    });

    const conversation = listAgentMessages(session.id, 20).map((m) => ({ role: m.role as 'user' | 'assistant' | 'system', content: m.content }));

    let plan: any;
    try {
      plan = await planAgentWithMiniMax({
        request,
        requester: ign,
        onlinePlayers: this.onlinePlayers(g, s),
        matchingItems: RUST_ITEMS,
        kits: listBuilderKits(g, s).map((x) => x.name),
        entities: AGENT_SUPPORT_ENTITIES.map((e) => `${e.shortname} (${e.name})`),
        policies: {
          maxCommands: cfg.maxCommands,
          maxItemAmount: cfg.maxItemAmount,
          maxEntities: cfg.maxEntities,
          allowTargetTeleport: cfg.allowTargetTeleport,
          chaosMode: cfg.chaosMode,
          blockExplosives: cfg.blockExplosives,
          blockRaid: cfg.blockRaid,
          requirePlayerOnline: cfg.requirePlayerOnline,
        },
        conversation,
        model: cfg.model,
      });
    } catch (e) {
      appendAgentMessage({ sessionId: session.id, role: 'assistant', content: `Provider error: ${e instanceof Error ? e.message : String(e)}` });
      return { kind: 'rejected', session: refreshed, code: 'provider_error', reason: e instanceof Error ? e.message : String(e) };
    }

    appendAgentMessage({ sessionId: session.id, role: 'assistant', content: JSON.stringify(plan), toolCallJson: JSON.stringify(plan) });

    const validated = validateAgentPlan(plan, {
      requester: ign,
      onlinePlayers: this.onlinePlayers(g, s),
      items: RUST_ITEMS.map((x) => x.shortname),
      kits: listBuilderKits(g, s).map((x) => x.name),
      entities: AGENT_SUPPORT_ENTITIES.map((x) => x.shortname),
      maxCommands: cfg.maxCommands,
      maxItemAmount: cfg.maxItemAmount,
      maxEntities: cfg.maxEntities,
      allowTargetTeleport: cfg.allowTargetTeleport,
      chaosMode: cfg.chaosMode,
      blockExplosives: cfg.blockExplosives,
      blockRaid: cfg.blockRaid,
      requirePlayerOnline: cfg.requirePlayerOnline,
      raidShortnames: defaultRaidShortnames(),
    });

    if (!validated.ok) {
      if (validated.code === 'clarify_request') {
        appendAgentMessage({ sessionId: session.id, role: 'assistant', content: validated.reason });
        return { kind: 'clarify', session: refreshed, message: validated.reason };
      }
      return { kind: 'rejected', session: refreshed, code: validated.code, reason: validated.reason };
    }

    if ((validated as any).commandCount === 0) {
      const msg = (validated as any).playerMessage as string;
      appendAgentMessage({ sessionId: session.id, role: 'assistant', content: msg });
      return { kind: 'clarify', session: refreshed, message: msg };
    }

    const proposal = this.persistProposal(refreshed, cfg, validated, plan);
    return { kind: 'proposal', session: refreshed, proposal, validated };
  }

  /** Persist a validated proposal; pricing engine used for totals. */
  private persistProposal(session: AgentSession, cfg: AgentConfig, validated: AgentValidated & { ok: true }, plan: any): AgentProposal {
    const items = (validated.lines || []).filter((l): l is Extract<AgentLine, { type: 'item' }> => l.type === 'item');
    const entities = (validated.lines || []).filter((l): l is Extract<AgentLine, { type: 'entity' }> => l.type === 'entity');
    const quote: Quote = computeQuote({
      guildId: session.guildId,
      serverId: session.serverId,
      config: cfg,
      messageCount: session.messageCount,
      items: items.map((it) => ({ shortname: it.shortname, amount: it.amount })),
      entities: entities.map((e) => ({ shortname: e.shortname, count: e.count })),
    });
    const id = `agp_${createHash('sha1').update(`${session.id}:${validated.commandCount}:${Date.now()}`).digest('hex').slice(0, 18)}`;
    const proposal = createAgentProposal({
      id,
      sessionId: session.id,
      guildId: session.guildId,
      serverId: session.serverId,
      userId: session.userId,
      ign: session.ign,
      status: 'pending_payment',
      deliveryMode: validated.deliveryMode,
      subtotalCents: quote.subtotalCents,
      feesCents: quote.feesCents,
      taxCents: quote.taxCents,
      discountCents: quote.discountCents,
      totalCents: quote.totalCents,
      currency: quote.currency,
      summary: validated.playerMessage,
      kitName: validated.kitName,
      itemLines: quote.itemLines.map((l) => l.type === 'item' ? ({ shortname: l.shortname, amount: l.amount, unitPriceCents: l.unitPriceCents, lineTotalCents: l.lineTotalCents, source: l.source }) : null).filter(Boolean) as any,
      entityLines: quote.entityLines.map((l) => l.type === 'entity' ? ({ shortname: l.shortname, count: l.count, unitPriceCents: l.unitPriceCents, lineTotalCents: l.lineTotalCents, source: l.source }) : null).filter(Boolean) as any,
      model: cfg.model,
      modelResponse: plan,
      stripePaymentIntentId: null,
      stripeCheckoutSessionId: null,
      stripeCheckoutUrl: null,
      stripeStatus: null,
      paymentMethod: cfg.paymentMode,
      creditsTotal: cfg.paymentMode === 'economy' ? quoteCredits(quote.totalCents, cfg.creditsPerUsd) : null,
      economyLedgerId: null,
      expiresAt: new Date(Date.now() + cfg.maxProposalMinutes * 60_000).toISOString(),
    });
    updateAgentSession(session.id, { state: 'awaiting_payment' });
    return proposal;
  }

  /**
   * Persistent rate limiter: max 8 messages per 60 seconds per (guild, user).
   * Survives restarts because the bucket is persisted via
   * `recordAgentRateHit`. The in-memory Map is kept as a hot-path cache.
   */
  private rateGate(g: string, userId: string): { ok: true } | { ok: false; retryAfter: number } {
    const key = `${g}:${userId}`;
    const now = Date.now();
    const window = 60_000;
    const max = 8;
    const cached = this.rate.get(key);
    if (cached && cached.resetAt > now && cached.count >= max) {
      return { ok: false, retryAfter: Math.ceil((cached.resetAt - now) / 1000) };
    }
    if (cached && cached.resetAt <= now) this.rate.delete(key);
    const state = recordAgentRateHit(g, userId, window, max);
    if (state.okToSend) {
      this.rate.set(key, { count: state.count, resetAt: now + window });
      return { ok: true };
    }
    const resetAt = Date.parse(state.windowStart) + window;
    this.rate.set(key, { count: state.count, resetAt });
    return { ok: false, retryAfter: Math.max(1, Math.ceil((resetAt - now) / 1000)) };
  }

  /**
   * Charge a proposal that uses the in-game Economy. Delegates to the atomic
   * `payProposalWithCredits` repository and, on success, enqueues fulfillment
   * exactly once via the attached `FulfillmentService`.
   *
   * AgentSupport no longer supports Stripe as a payment method (Stripe is
   * reserved for the SaaS billing of the bot itself). New proposals are
   * always created with `paymentMethod: 'economy'`.
   */
  async startEconomyCheckout(userId: string, proposalId: string): Promise<EconomyProposalPaymentResult> {
    const result = payProposalWithCredits({ userId, proposalId });
    if (result.kind === 'paid' && this.fulfillment) {
      try {
        await this.fulfillment.handleProposalPaid(result.proposal);
      } catch (e) {
        logAgentEvent({
          proposalId: result.proposal.id,
          sessionId: result.proposal.sessionId,
          kind: 'fulfillment_start_failed',
          payload: { err: e instanceof Error ? e.message : String(e) },
        });
      }
    }
    return result;
  }

  /**
   * Recover proposals that were paid (Stripe or Economy) but never enqueued
   * for fulfillment, e.g. because the process restarted after payment but
   * before the webhook/button finished scheduling. Delegates to the
   * FulfillmentService which already keeps its `planProposalActions` idempotent.
   */
  async recoverPaidWithoutFulfillments(limit = 25): Promise<number> {
    if (!this.fulfillment) return 0;
    return this.fulfillment.recoverPaidWithoutFulfillments(limit);
  }
}
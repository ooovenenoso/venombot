import type { Logger } from 'pino';
import { getDatabase } from '../../db/connection.js';
import {
  AgentFulfillment,
  AgentProposal,
  enqueueFulfillment,
  recoverInterruptedFulfillments,
  getAgentProposal,
  listDueFulfillments,
  listFulfillmentsForProposal,
  logAgentEvent,
  markFulfillmentCompleted,
  markFulfillmentFailed,
  markFulfillmentRunning,
  markFulfillmentSkipped,
  resetProposalFulfillments,
  updateAgentProposal,
  updateAgentSession,
} from '../../db/repositories/agent-support.js';
import { listPaidProposalsWithoutFulfillments } from '../../db/repositories/agent-support-economy.js';

export type FulfillmentAction =
  | { type: 'create_kit'; kitName: string; contents: Array<{ shortname: string; amount: number }> }
  | { type: 'give_kit'; kitName: string; target: string }
  | { type: 'give_item'; shortname: string; amount: number; target: string }
  | { type: 'spawn_entity'; entity: string; near: string; count: number }
  | { type: 'announce'; server: string; message: string };

export type RceCommandRunner = (guildId: string, serverId: string, command: string) => Promise<string | undefined>;

export type OnlineProbe = (guildId: string, serverId: string, ign: string) => boolean;

export type FulfillmentDeps = {
  runRce: RceCommandRunner;
  isOnline: OnlineProbe;
  log: Logger;
  pollIntervalMs?: number;
};

const ANNOUNCE_PREFIX = '[AGENT SUPPORT]';

function quote(s: string): string {
  return `"${String(s).replace(/"/g, '\\"')}"`;
}

export class FulfillmentService {
  private runRce: RceCommandRunner;
  private isOnline: OnlineProbe;
  private log: Logger;
  private timer: NodeJS.Timeout | null = null;
  private pollInFlight = false;

  constructor(deps: FulfillmentDeps) {
    this.runRce = deps.runRce;
    this.isOnline = deps.isOnline;
    this.log = deps.log;
    this.intervalMs = deps.pollIntervalMs ?? 5_000;
  }
  private intervalMs: number;

  start(): void {
    if (this.timer) return;
    const recovered = recoverInterruptedFulfillments();
    if (recovered > 0) this.log.warn({ recovered }, 'recovered interrupted fulfillment rows for manual retry');
    const planned = this.recoverPaidWithoutFulfillments();
    if (planned > 0) this.log.warn({ planned }, 'planned fulfillments for previously paid proposals');
    this.timer = setInterval(() => { this.pollOnce().catch((e) => this.log.warn({ err: e instanceof Error ? e.message : String(e) }, 'fulfillment poll failed')); }, this.intervalMs);
    if (this.timer.unref) this.timer.unref();
    this.log.info({ intervalMs: this.intervalMs }, 'fulfillment service started');
  }
  stop(): void { if (this.timer) { clearInterval(this.timer); this.timer = null; } }

  /** Plan fulfillment rows for any paid proposal that doesn't have any yet. Idempotent. */
  recoverPaidWithoutFulfillments(limit = 25): number {
    const pending = listPaidProposalsWithoutFulfillments(limit);
    let planned = 0;
    for (const p of pending) {
      this.planProposalActions(p);
      planned += 1;
    }
    return planned;
  }

  /** Build the per-step RCE command for a fulfillment action. */
  static toCommand(action: FulfillmentAction): string {
    switch (action.type) {
      case 'create_kit': {
        const parts: string[] = [];
        for (const it of action.contents) {
          parts.push(`inventory.giveto ${quote(action.kitName)} ${quote(it.shortname)} ${Math.max(1, Math.floor(it.amount))}`);
        }
        return parts.join('\n');
      }
      case 'give_kit':
        return `inventory.giveto ${quote(action.target)} ${quote(action.kitName)} 1`;
      case 'give_item':
        return `inventory.giveto ${quote(action.target)} ${quote(action.shortname)} ${Math.max(1, Math.floor(action.amount))}`;
      case 'spawn_entity':
        return `entity.spawn ${quote(action.entity)} ${quote(action.near)} ${Math.max(1, Math.floor(action.count))}`;
      case 'announce':
        return `global.say ${quote(`<color=#AA66FF><b>${ANNOUNCE_PREFIX}</b></color> ${action.message}`)}`;
      default:
        throw new Error(`Unsupported action type`);
    }
  }

  /**
   * Build the in-server announcement message shown to players after a proposal
   * is delivered. Includes the credits charged for Economy-paid orders so the
   * community can see the in-game economy flowing through AgentSupport.
   */
  static formatAnnouncement(p: AgentProposal): string {
    const base = `Proposal ${p.id} delivered.`;
    if (p.paymentMethod === 'economy' && typeof p.creditsTotal === 'number') {
      return `${base} Charged ${p.creditsTotal} Credits from ${p.ign}.`;
    }
    return base;
  }

  /** Plan + enqueue the actions for a freshly-paid proposal. Idempotent: clears any previous queue. */
  planProposalActions(p: AgentProposal): void {
    const items = (p.itemLines ?? []) as Array<{ shortname: string; amount: number }>;
    const entities = (p.entityLines ?? []) as Array<{ shortname: string; count: number; nearPlayer?: string }>;
    const kitName = p.kitName ?? `AgentCart_${p.id}`;
    let step = 1;
    const plan: Array<{ action: FulfillmentAction; delayMs: number }> = [];

    const mode = p.deliveryMode;
    if (mode === 'kit_then_local' || mode === 'mixed') {
      // Step A: create the kit by pushing items into a container named after the proposal.
      const kitContents = items.map((it) => ({ shortname: it.shortname, amount: it.amount }));
      if (kitContents.length) {
        plan.push({ action: { type: 'create_kit', kitName, contents: kitContents }, delayMs: 0 });
      }
      // Step B: give the kit (or each item) to the requester.
      plan.push({ action: { type: 'give_kit', kitName, target: p.ign }, delayMs: 1500 });
    } else if (mode === 'local_entities') {
      // No kit; still give each item locally if any.
      for (const it of items) {
        plan.push({ action: { type: 'give_item', shortname: it.shortname, amount: it.amount, target: p.ign }, delayMs: 500 });
      }
    }

    for (const en of entities) {
      plan.push({ action: { type: 'spawn_entity', entity: en.shortname, near: p.ign, count: en.count }, delayMs: 1000 });
    }
    plan.push({ action: { type: 'announce', server: p.serverId, message: FulfillmentService.formatAnnouncement(p) }, delayMs: 500 });

    getDatabase().transaction(() => {
      const existing = getDatabase().prepare(`SELECT COUNT(*) AS count FROM agentsupport_fulfillments WHERE proposal_id=?`).get(p.id) as { count: number };
      if (existing.count > 0) return;
      for (const entry of plan) {
        enqueueFulfillment({
          proposalId: p.id,
          guildId: p.guildId,
          serverId: p.serverId,
          userId: p.userId,
          ign: p.ign,
          step: step++,
          actionType: entry.action.type,
          payload: entry.action as unknown as Record<string, unknown>,
          maxAttempts: 5,
          delayMs: entry.delayMs,
        });
      }
      logAgentEvent({ proposalId: p.id, kind: 'plan_created', payload: { steps: plan.length, mode } });
    })();
  }

  async handleProposalPaid(p: AgentProposal): Promise<void> {
    if (!['paid', 'fulfilled'].includes(p.status)) {
      logAgentEvent({ proposalId: p.id, kind: 'paid_skip', payload: { status: p.status, method: p.paymentMethod } });
      return;
    }
    // AgentSupport only supports Economy payments. A paid proposal without a
    // ledger row is anomalous — log and skip rather than plan fulfillment.
    if (p.paymentMethod !== 'economy' || !p.economyLedgerId) {
      logAgentEvent({ proposalId: p.id, kind: 'paid_no_ledger', payload: { status: p.status, method: p.paymentMethod } });
      return;
    }
    this.planProposalActions(p);
    logAgentEvent({ proposalId: p.id, kind: 'paid', payload: { method: 'economy', ledgerId: p.economyLedgerId } });
    await this.pollOnce();
  }

  async handleProposalCancelled(p: AgentProposal): Promise<void> {
    resetProposalFulfillments(p.id);
    logAgentEvent({ proposalId: p.id, kind: 'cancelled', payload: {} });
  }

  async pollOnce(): Promise<number> {
    if (this.pollInFlight) return 0;
    this.pollInFlight = true;
    try {
    const due = listDueFulfillments(25);
    let completed = 0;
    for (const f of due) {
      const ok = await this.executeOne(f);
      if (ok) completed += 1;
    }
    return completed;
    } finally {
      this.pollInFlight = false;
    }
  }

  private async executeOne(f: AgentFulfillment): Promise<boolean> {
    const proposal = getAgentProposal(f.proposalId);
    if (!proposal) {
      markFulfillmentSkipped(f.id, 'proposal_missing');
      return false;
    }
    if (proposal.status === 'cancelled' || proposal.status === 'expired') {
      markFulfillmentSkipped(f.id, `proposal_${proposal.status}`);
      return false;
    }
    // Online gating for any step that depends on the player (give_* and spawn_*).
    // Issue 4: the previous code path called markFulfillmentRunning() (which does
    // `attempts = attempts + 1`) AND then markFulfillmentFailed(id, reason, true) (which keeps
    // the existing attempts counter but flips status back to pending). That meant each offline
    // poll-tick incremented `attempts` by 1, and re-running the failed query then incremented
    // it by another 1 on the next cycle, exhausting the budget twice as fast. The fix is to
    // only mark running when we're actually about to run RCE; for offline requeue we just flip
    // status back to pending with a +30s backoff and bump attempts once.
    if (['give_item', 'give_kit', 'spawn_entity'].includes(f.actionType)) {
      if (!this.isOnline(f.guildId, f.serverId, f.ign)) {
        if (f.attempts + 1 >= f.maxAttempts) {
          getDatabase().prepare(`UPDATE agentsupport_fulfillments SET status='failed', attempts=attempts+1, last_error='player_offline', completed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'`).run(f.id);
          this.maybeMarkProposalFailed(proposal);
          return false;
        }
        // Re-queue once; markFulfillmentFailed with requeue=true already does attempts++-via-markFulfillmentRunning-effect
        // … no: it doesn't. We need a dedicated "increment + requeue" path. Use markFulfillmentFailed
        // (which preserves attempts) and rely on a separate "tick" bump via markFulfillmentRunning
        // only when we actually attempt the RCE call. So here we just re-queue without bumping.
        getDatabase()
          .prepare(`UPDATE agentsupport_fulfillments SET status='pending', attempts=attempts+1, last_error=?, scheduled_for=datetime(CURRENT_TIMESTAMP, '+30 seconds') WHERE id=? AND status='pending'`)
          .run('player_offline', f.id);
        return false;
      }
    }

    if (!markFulfillmentRunning(f.id)) return false;
    const currentAttempt = f.attempts + 1;
    try {
      const cmd = FulfillmentService.toCommand(f.payload as unknown as FulfillmentAction);
      const resp = await this.runRce(f.guildId, f.serverId, cmd);
      const out = resp ? String(resp) : '';
      if (looksLikeError(out)) {
        const requeue = currentAttempt < f.maxAttempts;
        markFulfillmentFailed(f.id, out || 'rce_error', requeue);
        if (!requeue) this.maybeMarkProposalFailed(proposal);
        logAgentEvent({ proposalId: f.proposalId, kind: 'fulfillment_failed', payload: { step: f.step, action: f.actionType, error: out } });
        return false;
      }
      markFulfillmentCompleted(f.id, out);
      logAgentEvent({ proposalId: f.proposalId, kind: 'fulfillment_completed', payload: { step: f.step, action: f.actionType, response: out.slice(0, 400) } });
      this.maybeCompleteProposal(proposal);
      return true;
    } catch (e) {
      const requeue = currentAttempt < f.maxAttempts;
      markFulfillmentFailed(f.id, e instanceof Error ? e.message : String(e), requeue);
      if (!requeue) this.maybeMarkProposalFailed(proposal);
      logAgentEvent({ proposalId: f.proposalId, kind: 'fulfillment_error', payload: { step: f.step, action: f.actionType, error: e instanceof Error ? e.message : String(e) } });
      return false;
    }
  }

  private maybeCompleteProposal(p: AgentProposal): void {
    // Mark fulfilled only if every step is completed.
    const total = listFulfillmentsForProposal(p.id);
    const remaining = total.filter((x) => x.status === 'pending' || x.status === 'running');
    if (total.length > 0 && total.every((x) => x.status === 'completed' || x.status === 'skipped') && remaining.length === 0) {
      updateAgentProposal(p.id, { status: 'fulfilled', fulfilledAt: new Date().toISOString() });
      updateAgentSession(p.sessionId, { state: 'fulfilled' });
      logAgentEvent({ proposalId: p.id, kind: 'proposal_fulfilled', payload: {} });
    }
  }

  private maybeMarkProposalFailed(p: AgentProposal): void {
    const all = listFulfillmentsForProposal(p.id);
    const failed = all.filter((x) => x.status === 'failed');
    if (failed.length > 0 && all.every((x) => x.status === 'completed' || x.status === 'failed' || x.status === 'skipped')) {
      updateAgentProposal(p.id, { status: 'failed' });
      updateAgentSession(p.sessionId, { state: 'failed' });
      logAgentEvent({ proposalId: p.id, kind: 'proposal_failed', payload: { failedSteps: failed.length } });
    }
  }
}

function looksLikeError(out: string): boolean {
  if (!out) return false;
  return /(^|\b)(error|failed|invalid|unknown|cannot|not found|denied)(\b|!|\.)/i.test(out);
}
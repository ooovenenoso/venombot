import type { ModuleContext } from '../index.js';
import { AgentManager } from './manager.js';
import {
  agentSupportAdminAutocomplete,
  agentSupportAdminCommandData,
  handleAgentSupportAdmin,
} from './admin-command.js';
import {
  agentSupportAdjustModalId,
  agentSupportAutocomplete,
  agentSupportClarifyModalId,
  agentSupportCommandData,
  agentSupportRequestModalId,
  handleAgentSupport,
  handleAgentSupportAdjust,
  handleAgentSupportAdjustModal,
  handleAgentSupportCancel,
  handleAgentSupportClarify,
  handleAgentSupportClarifyModal,
  handleAgentSupportModal,
  handleAgentSupportPay,
} from './command.js';
import { FulfillmentService } from './fulfillment.js';
import { rce } from '../../rce/bridge.js';
import { RCEEvent } from 'rce.js';

const playerScope = (raw: any): { guildId: string; serverId: string } | null => {
  const id = raw?.server?.identifier ?? raw?.serverIdentifier;
  if (!id) return null;
  const [guildId, serverId] = String(id).split(':', 2);
  return guildId && serverId ? { guildId, serverId } : null;
};

/**
 * Register the AgentSupport module.
 *
 * AgentSupport is Economy-only — Stripe is reserved for the SaaS billing of
 * the bot itself. Every new proposal is paid with in-game Credits via
 * `payProposalWithCredits`, and fulfillment is driven by the in-process
 * `FulfillmentService` polling the RCE bridge.
 */
export function register(ctx: ModuleContext): void {
  const manager = new AgentManager();

  const fulfillment = new FulfillmentService({
    runRce: async (g, s, cmd) => rce.sendCommand(g, s, cmd),
    isOnline: (g, s, ign) => manager.isOnline(g, s, ign),
    log: ctx.log.child({ module: 'agent-support', component: 'fulfillment' }),
    pollIntervalMs: 5_000,
  });
  manager.attachFulfillmentService(fulfillment);
  (ctx.client as any).agentSupportFulfillment = fulfillment;

  // Recover any proposals that were paid but not yet enqueued for
  // fulfillment (e.g. process restarted between payment and the in-process
  // hook that calls handleProposalPaid).
  fulfillment.start();

  ctx.rce.on(RCEEvent.PlayerJoined, (raw: any) => {
    const s = playerScope(raw);
    const p = raw?.player?.ign ?? raw?.player;
    if (s && p) manager.playerOnline(s.guildId, s.serverId, String(p));
  });
  ctx.rce.on(RCEEvent.PlayerLeft, (raw: any) => {
    const s = playerScope(raw);
    const p = raw?.player?.ign ?? raw?.player;
    if (s && p) manager.playerOffline(s.guildId, s.serverId, String(p));
  });
  ctx.rce.on(RCEEvent.PlayerListUpdated, (raw: any) => {
    const s = playerScope(raw);
    if (!s) return;
    const joined = raw?.joined ?? [];
    const left = raw?.left ?? [];
    for (const p of joined) {
      const ign = String(p?.ign ?? p);
      manager.playerOnline(s.guildId, s.serverId, ign);
    }
    for (const p of left) {
      const ign = String(p?.ign ?? p);
      manager.playerOffline(s.guildId, s.serverId, ign);
    }
  });

  ctx.addCommand('agentsupport', agentSupportCommandData, (i) => handleAgentSupport(i, manager));
  ctx.addCommand('agentsupport-admin', agentSupportAdminCommandData, (i) => handleAgentSupportAdmin(i, manager));
  ctx.addAutocomplete('agentsupport', agentSupportAutocomplete);
  ctx.addAutocomplete('agentsupport-admin', agentSupportAdminAutocomplete);

  ctx.addModal(agentSupportRequestModalId, (i) => handleAgentSupportModal(i, manager));
  ctx.addModal(agentSupportAdjustModalId, (i) => handleAgentSupportAdjustModal(i, manager));
  ctx.addModal(agentSupportClarifyModalId, (i) => handleAgentSupportClarifyModal(i, manager));
  // Component handlers for the proposal embed's Pay, Adjust and Cancel buttons.
  // The proposal id is appended to the customId so each action is scoped to one proposal.
  ctx.addComponent('agentsupport:pay', (i) => handleAgentSupportPay(i as any, manager));
  ctx.addComponent('agentsupport:adjust', (i) => handleAgentSupportAdjust(i as any));
  ctx.addComponent('agentsupport:cancel', (i) => handleAgentSupportCancel(i as any, manager));
  // The clarify embed offers a "Reply with more details" button that opens a
  // modal pre-bound to the active session id. The session id is appended to
  // the customId so the modal submit re-enters sendUserTurn with the right
  // conversation context.
  ctx.addComponent('agentsupport:clarify', (i) => handleAgentSupportClarify(i as any));

  ctx.log.info({
    paymentMethod: 'economy',
    fulfillment: true,
  }, 'AgentSupport module registered (Economy-only, fulfillment).');
}

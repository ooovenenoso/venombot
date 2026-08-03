import { AGENT_SUPPORT_ENTITIES } from './entity-catalog.js';

export type AgentContext = {
  requester: string;
  onlinePlayers: string[];
  items: string[];
  kits: string[];
  entities: string[];
  maxCommands: number;
  maxItemAmount: number;
  maxEntities: number;
  allowTargetTeleport: boolean;
  chaosMode: boolean;
  blockExplosives: boolean;
  blockRaid: boolean;
  requirePlayerOnline: boolean;
  /** Comma-separated shortnames considered "raid" (auto-blocked when blockRaid). */
  raidShortnames: string[];
};

export type AgentLine =
  | { type: 'item'; shortname: string; amount: number; delaySeconds: number }
  | { type: 'kit'; kit: string; delaySeconds: number }
  | { type: 'entity'; shortname: string; near: string; count: number; delaySeconds: number };

export type AgentValidated =
  | { ok: true; commandCount: number; lines: AgentLine[]; deliveryMode: 'kit_then_local' | 'local_entities' | 'mixed'; kitName: string | null; playerMessage: string }
  | { ok: false; code: string; reason: string };

const RAID_DEFAULT = [
  'ammo.rocket',
  'ammo.rocket.basic',
  'ammo.rocket.fire',
  'ammo.rocket.hv',
  'ammo.rocket.mlrs',
  'ammo.rocket.seeker',
  'ammo.rocket.sam',
  'ammo.rifle.explosive',
  'ammo.grenadelauncher.he',
  'ammo.grenadelauncher.buckshot',
  'ammo.grenadelauncher.smoke',
  'explosive.satchel',
  'explosive.timed',
  'rocket.launcher',
  'rocket.launcher.rpg7',
  'samsite',
  'multiplegrenadelauncher',
  'guntrap',
  'autoturret',
  'flamethrower',
  'landmine',
  'trap.landmine',
  'spikes.floor',
  'flameturret',
  'teslacoil',
];

const RAIL_TOOLS_DEFAULT = [
  'chainsaw',
  'jackhammer',
  'pickaxe',
  'rock',
  'torch',
];

const RAID_BUNDLE = new Set<string>([...RAID_DEFAULT, ...RAIL_TOOLS_DEFAULT].map((s) => s.toLowerCase()));

const fail = (code: string, reason: string): AgentValidated => ({ ok: false, code, reason });
const canonical = (values: string[], name: unknown) =>
  values.find((x) => x.toLowerCase() === String(name ?? '').toLowerCase());

export function defaultRaidShortnames(): string[] {
  return Array.from(RAID_BUNDLE);
}

export function isRaidTool(s: string, ctx: AgentContext): boolean {
  const lower = String(s ?? '').toLowerCase();
  if (RAID_BUNDLE.has(lower)) return true;
  const extra = (ctx.raidShortnames || []).map((r) => r.toLowerCase());
  return extra.includes(lower);
}

export function validateAgentPlan(plan: any, c: AgentContext): AgentValidated {
  if (!plan || typeof plan !== 'object') return fail('invalid_plan', 'The agent response is not a valid object.');
  const decision = String(plan.decision ?? '');
  if (decision === 'unrealistic') return fail('unrealistic', String(plan.reason ?? 'The agent did not find a valid proposal.'));
  if (decision === 'unsafe') return fail('unsafe', String(plan.reason ?? 'The proposal was blocked as unsafe.'));
  if (decision === 'too_complex') return fail('too_complex', String(plan.reason ?? 'The proposal exceeded the command budget.'));
  if (decision === 'clarify_request') return { ok: true, commandCount: 0, lines: [], deliveryMode: 'mixed', kitName: null, playerMessage: String(plan.player_message ?? plan.reason ?? 'Please clarify your request.') };
  if (decision !== 'propose_cart') return fail('invalid_plan', `Unsupported decision: ${decision || 'unknown'}.`);
  const cart = plan.cart && typeof plan.cart === 'object' ? plan.cart : null;
  if (!cart) return fail('invalid_plan', 'The proposal did not include a cart.');
  const items = Array.isArray(cart.items) ? cart.items : [];
  const entities = Array.isArray(cart.entities) ? cart.entities : [];
  if (!items.length && !entities.length) return fail('empty_cart', 'The cart is empty.');
  const lines: AgentLine[] = [];
  let commandCount = 0;
  const deliveryMode = (cart.delivery_mode === 'kit_then_local' || cart.delivery_mode === 'local_entities' || cart.delivery_mode === 'mixed') ? cart.delivery_mode : 'mixed';
  for (const raw of items) {
    const item = canonical(c.items, (raw as any).shortname);
    const amount = Math.floor(Number((raw as any).amount ?? 1));
    const delay = Math.max(0, Math.min(3600, Number((raw as any).delay_seconds ?? 0)));
    if (!item) return fail('unknown_item', `Item "${(raw as any).shortname}" is not in the catalog.`);
    if (c.blockExplosives && /^ammo\.(rocket|rifle\.explosive|grenadelauncher)/.test(item.toLowerCase())) {
      return fail('blocked_explosive', 'Explosive ammunition is not available for purchase.');
    }
    if (c.blockRaid && isRaidTool(item, c)) {
      return fail('blocked_raid', `Raid item "${item}" is not available for purchase.`);
    }
    if (!Number.isFinite(amount) || amount < 1) return fail('item_limit', `Amount for ${item} must be at least 1.`);
    if (amount > c.maxItemAmount) return fail('item_limit', `Amount for ${item} exceeds the limit (${c.maxItemAmount}).`);
    lines.push({ type: 'item', shortname: item, amount, delaySeconds: delay });
    commandCount += 1;
  }
  for (const raw of entities) {
    const entity = canonical(c.entities, (raw as any).shortname);
    const near = canonical(c.onlinePlayers, (raw as any).near_player) ?? (c.requirePlayerOnline ? null : c.requester);
    const count = Math.max(1, Math.min(50, Math.floor(Number((raw as any).count ?? 1))));
    const delay = Math.max(0, Math.min(3600, Number((raw as any).delay_seconds ?? 0)));
    if (!entity) return fail('unknown_entity', `Entity "${(raw as any).shortname}" is not in the spawnable catalog.`);
    if (c.requirePlayerOnline && !near) return fail('player_offline', 'A target player must be online for entity spawn.');
    lines.push({ type: 'entity', shortname: entity, near: near || c.requester, count, delaySeconds: delay });
    commandCount += 1;
  }
  if (commandCount > c.maxCommands) return fail('too_complex', `The proposal expanded to ${commandCount} actions, exceeding the limit of ${c.maxCommands}.`);
  const kitName = deliveryMode === 'kit_then_local' || deliveryMode === 'mixed' ? String(cart.kit_name ?? `AgentCart_${Date.now().toString(36)}`).slice(0, 60) : null;
  return { ok: true, commandCount, lines, deliveryMode, kitName, playerMessage: String(plan.player_message ?? 'Proposal ready.') };
}

export { AGENT_SUPPORT_ENTITIES };
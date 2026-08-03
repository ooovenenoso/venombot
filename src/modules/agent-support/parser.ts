export type AgentRole = 'system' | 'user' | 'assistant' | 'tool';

export interface AgentPlan {
  decision: 'propose_cart' | 'clarify_request' | 'unrealistic' | 'unsafe' | 'too_complex' | 'invalid_plan';
  reason: string;
  player_message: string;
  cart?: {
    items?: Array<{ shortname: string; amount: number }>;
    entities?: Array<{ shortname: string; near_player?: string; count?: number; delay_seconds?: number }>;
    kit_name?: string;
    delivery_mode: 'kit_then_local' | 'local_entities' | 'mixed';
  };
  actions?: Array<Record<string, unknown>>;
}

const TRIGGER = /^\s*(?:agent\s+support|agent|pedido|comprar|buy|order|agente)\b[:,\s-]+(.*)$/i;

export function parseAgentRequest(content: string): string | null {
  if (!content) return null;
  const first = content.split(/\r?\n/)[0]?.trim();
  if (!first) return null;
  const m = first.match(TRIGGER);
  if (!m) return null;
  return (m[1] ?? '').trim() || null;
}

export function isAgentSupportContent(content: string): boolean {
  return Boolean(content && parseAgentRequest(content) !== null);
}
import { getEntityPrice, getItemPrice } from '../../db/repositories/agent-support.js';
import { AgentConfig } from '../../db/repositories/agent-support.js';
import { RUST_ITEMS } from '../kit-builder/item-catalog.js';
import { AGENT_SUPPORT_ENTITIES } from './entity-catalog.js';

const DEFAULT_ITEM_CENT_BUCKETS: Record<string, number> = {
  // Reduced by an additional 50% from the already-discounted defaults. Values
  // that produce half-cents are rounded to the nearest cent (half-up) because
  // quotes and Stripe amounts persist integer cents.
  common: 3,
  uncommon: 7,
  rare: 13,
  epic: 63,
  legendary: 125,
};

const RARE_PREFIXES = [
  'gun.',
  'rifle.',
  'smg.',
  'shotgun.',
  'lmg.',
  'pistol.',
  'ammo.rifle',
  'ammo.pistol',
];

const EPIC_PREFIXES = ['hazmat.', 'heavy.', 'metal.facemask', 'roadsign.', 'lethal.'];

export type QuoteLine =
  | { type: 'item'; shortname: string; amount: number; unitPriceCents: number; lineTotalCents: number; source: 'override' | 'default' | 'unpriced' }
  | { type: 'entity'; shortname: string; count: number; unitPriceCents: number; lineTotalCents: number; source: 'override' | 'default' | 'unpriced' };

export type Quote = {
  currency: string;
  itemLines: QuoteLine[];
  entityLines: QuoteLine[];
  subtotalCents: number;
  feesCents: number;
  taxCents: number;
  discountCents: number;
  totalCents: number;
  unpricedCount: number;
};

/** Bucket heuristic for unpriced items, in cents per unit. */
export function defaultItemUnitPrice(shortname: string): number {
  const lower = shortname.toLowerCase();
  for (const p of EPIC_PREFIXES) if (lower.startsWith(p)) return DEFAULT_ITEM_CENT_BUCKETS.epic;
  for (const p of RARE_PREFIXES) if (lower.startsWith(p)) return DEFAULT_ITEM_CENT_BUCKETS.rare;
  const item = RUST_ITEMS.find((x) => x.shortname === lower);
  if (!item) return DEFAULT_ITEM_CENT_BUCKETS.uncommon;
  if (/Weapon|Rifle|Shotgun|SMG|Pistol|LMG|Bow/i.test(item.name)) return DEFAULT_ITEM_CENT_BUCKETS.rare;
  if (/Armor|Helmet|Facemask|Kevlar/i.test(item.name)) return DEFAULT_ITEM_CENT_BUCKETS.rare;
  if (/Tool|Chainsaw|Jackhammer|Hammer/i.test(item.name)) return DEFAULT_ITEM_CENT_BUCKETS.uncommon;
  return DEFAULT_ITEM_CENT_BUCKETS.common;
}

/** Per-entity default in cents (per spawn, regardless of count).
 *
 * Entity prices are approximately 2% of the original defaults: the original
 * table was reduced by 75%, then by 90% from that result, then by another 20%.
 * The rowboat-specific rule intentionally precedes the generic "boat" rule.
 */
export function defaultEntityUnitPrice(shortname: string): number {
  const lower = shortname.toLowerCase();
  if (lower.startsWith('minicopter') || lower.includes('helicopter')) return 30_00;
  if (lower.startsWith('rowboat')) return 4_00;
  if (lower.includes('submarine') || lower.includes('boat')) return 16_00;
  if (lower.includes('horse') || lower === 'ridablehorse' || lower === 'testridablehorse') return 5_00;
  if (['bear', 'wolf', 'boar'].includes(lower)) return 1_00;
  if (['chicken', 'shark', 'deer'].includes(lower)) return 50;
  if (lower.includes('crate')) return 60;
  if (lower.includes('workbench') || lower.includes('furnace') || lower.includes('recycler') || lower.includes('box.wooden')) return 2_00;
  return 1_50;
}

export function getCatalogItemNames(): string[] {
  return RUST_ITEMS.map((x) => x.shortname);
}

export function getCatalogEntityNames(): string[] {
  return AGENT_SUPPORT_ENTITIES.map((e) => e.shortname);
}

/** Resolve the unit price in cents for an item on a server. */
export function resolveItemPriceCents(g: string, s: string, shortname: string, currency: string): { cents: number; source: QuoteLine['source'] } {
  const override = getItemPrice(g, s, shortname);
  if (override && override.currency.toUpperCase() === currency.toUpperCase()) return { cents: override.unitPriceCents, source: 'override' };
  if (override && override.unitPriceCents > 0) return { cents: override.unitPriceCents, source: 'override' };
  if (override && override.unitPriceCents === 0) return { cents: 0, source: 'unpriced' };
  return { cents: defaultItemUnitPrice(shortname), source: 'default' };
}

export function resolveEntityPriceCents(g: string, s: string, entity: string, currency: string): { cents: number; source: QuoteLine['source'] } {
  const override = getEntityPrice(g, s, entity);
  if (override && override.currency.toUpperCase() === currency.toUpperCase()) return { cents: override.unitPriceCents, source: 'override' };
  if (override && override.unitPriceCents > 0) return { cents: override.unitPriceCents, source: 'override' };
  if (override && override.unitPriceCents === 0) return { cents: 0, source: 'unpriced' };
  return { cents: defaultEntityUnitPrice(entity), source: 'default' };
}

export type PricingInput = {
  guildId: string;
  serverId: string;
  config: AgentConfig;
  messageCount: number;
  taxRateBps?: number;
  discountCents?: number;
  items: Array<{ shortname: string; amount: number }>;
  entities: Array<{ shortname: string; count: number }>;
};

export function computeQuote(input: PricingInput): Quote {
  const cfg = input.config;
  const currency = cfg.currency.toUpperCase();
  const taxRateBps = Math.max(0, Math.min(2000, Number(input.taxRateBps ?? 0)));
  const discountCents = Math.max(0, Math.floor(Number(input.discountCents ?? 0)));
  const itemLines: QuoteLine[] = [];
  const entityLines: QuoteLine[] = [];
  let unpriced = 0;
  for (const it of input.items) {
    const { cents, source } = resolveItemPriceCents(input.guildId, input.serverId, it.shortname, currency);
    const total = cents * it.amount;
    itemLines.push({ type: 'item', shortname: it.shortname, amount: it.amount, unitPriceCents: cents, lineTotalCents: total, source });
    if (source === 'unpriced' || cents === 0) unpriced += 1;
  }
  for (const en of input.entities) {
    const { cents, source } = resolveEntityPriceCents(input.guildId, input.serverId, en.shortname, currency);
    const total = cents * en.count;
    entityLines.push({ type: 'entity', shortname: en.shortname, count: en.count, unitPriceCents: cents, lineTotalCents: total, source });
    if (source === 'unpriced' || cents === 0) unpriced += 1;
  }
  const subtotal = itemLines.reduce((acc, l) => acc + l.lineTotalCents, 0) + entityLines.reduce((acc, l) => acc + l.lineTotalCents, 0);
  const fees = cfg.baseFeeCents + cfg.messageFeeCents * Math.max(1, input.messageCount);
  const taxable = Math.max(0, subtotal - discountCents);
  const tax = Math.round((taxable * taxRateBps) / 10_000);
  const total = Math.max(0, subtotal + fees + tax - discountCents);
  return {
    currency,
    itemLines,
    entityLines,
    subtotalCents: subtotal,
    feesCents: fees,
    taxCents: tax,
    discountCents,
    totalCents: total,
    unpricedCount: unpriced,
  };
}

export function formatMoney(amountCents: number, currency: string): string {
  const cur = currency.toUpperCase();
  const sign = amountCents < 0 ? '-' : '';
  const abs = Math.abs(amountCents);
  const major = Math.floor(abs / 100);
  const minor = abs % 100;
  const symbols: Record<string, string> = { USD: '$', EUR: '€', GBP: '£', MXN: 'MX$', COP: 'COL$', ARS: 'AR$', BRL: 'R$' };
  const sym = symbols[cur] ?? `${cur} `;
  return `${sign}${sym}${major.toLocaleString('en-US')}.${minor.toString().padStart(2, '0')}`;
}
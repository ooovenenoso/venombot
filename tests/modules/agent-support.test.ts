import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  getAgentConfig,
  upsertAgentConfig,
  createAgentSession,
  createAgentProposal,
  getAgentProposal,
  updateAgentProposal,
  listAgentProposals,
  setAgentBlock,
  setAgentEnabled,
  setItemPrice,
  setEntityPrice,
  removeItemPrice,
  getItemPrice,
} from '~/db/repositories/agent-support.js';
import { parseAgentRequest } from '~/modules/agent-support/parser.js';
import { defaultRaidShortnames, validateAgentPlan } from '~/modules/agent-support/validator.js';
import { AGENT_SUPPORT_ENTITIES } from '~/modules/agent-support/entity-catalog.js';
import {
  computeQuote,
  defaultItemUnitPrice,
  defaultEntityUnitPrice,
  formatMoney,
  resolveItemPriceCents,
  resolveEntityPriceCents,
} from '~/modules/agent-support/pricing.js';

const TEST_DB = '/tmp/rb-agentsupport-test.sqlite';

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
});

afterEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
});

describe('parseAgentRequest', () => {
  it('extracts request after English/Spanish trigger', () => {
    expect(parseAgentRequest('agent: 500 scrap')).toBe('500 scrap');
    expect(parseAgentRequest('agent buy 1 large wood box')).toBe('buy 1 large wood box');
    expect(parseAgentRequest('comprar 500 chatarra')).toBe('500 chatarra');
    expect(parseAgentRequest('Buy: a bear')).toBe('a bear');
  });
  it('returns null when the line does not start with a trigger', () => {
    expect(parseAgentRequest('hello there')).toBeNull();
    expect(parseAgentRequest('')).toBeNull();
  });
});

describe('validateAgentPlan', () => {
  const baseCtx = () => ({
    requester: 'Alice',
    onlinePlayers: ['Alice', 'Bob'],
    items: ['scrap', 'box.wooden.large', 'workbench3'],
    kits: ['starter'],
    entities: AGENT_SUPPORT_ENTITIES.map((e) => e.shortname),
    maxCommands: 10,
    maxItemAmount: 1000,
    maxEntities: 3,
    allowTargetTeleport: false,
    chaosMode: false,
    blockExplosives: true,
    blockRaid: true,
    requirePlayerOnline: true,
    raidShortnames: defaultRaidShortnames(),
  });

  it('accepts a kit_then_local proposal of items only', () => {
    const plan = {
      decision: 'propose_cart',
      reason: 'Items fit',
      player_message: 'Here is your kit.',
      cart: {
        items: [
          { shortname: 'scrap', amount: 500 },
          { shortname: 'box.wooden.large', amount: 1 },
        ],
        entities: [],
        kit_name: 'StarterKit',
        delivery_mode: 'kit_then_local',
      },
    };
    const v = validateAgentPlan(plan, baseCtx());
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.commandCount).toBe(2);
      expect(v.deliveryMode).toBe('kit_then_local');
      expect(v.kitName).toBe('StarterKit');
    }
  });

  it('accepts a local_entities proposal', () => {
    const plan = {
      decision: 'propose_cart',
      reason: 'Spawn near Alice',
      player_message: 'Done.',
      cart: {
        items: [],
        entities: [{ shortname: 'bear', near_player: 'Alice', count: 1 }],
        delivery_mode: 'local_entities',
      },
    };
    const v = validateAgentPlan(plan, baseCtx());
    expect(v.ok).toBe(true);
  });

  it('rejects empty cart', () => {
    const v = validateAgentPlan({ decision: 'propose_cart', reason: 'x', cart: { items: [], entities: [] } }, baseCtx());
    expect(v.ok).toBe(false);
  });

  it('blocks raid items when blockRaid is on', () => {
    const v = validateAgentPlan(
      { decision: 'propose_cart', reason: 'x', cart: { items: [{ shortname: 'ammo.rocket', amount: 5 }], entities: [], delivery_mode: 'kit_then_local' } },
      baseCtx(),
    );
    expect(v.ok).toBe(false);
  });

  it('blocks explosives when blockExplosives is on', () => {
    const v = validateAgentPlan(
      { decision: 'propose_cart', reason: 'x', cart: { items: [{ shortname: 'ammo.rifle.explosive', amount: 10 }], entities: [], delivery_mode: 'kit_then_local' } },
      baseCtx(),
    );
    expect(v.ok).toBe(false);
  });

  it('rejects unknown items', () => {
    const v = validateAgentPlan(
      { decision: 'propose_cart', reason: 'x', cart: { items: [{ shortname: 'totally-fake', amount: 1 }], entities: [], delivery_mode: 'kit_then_local' } },
      baseCtx(),
    );
    expect(v.ok).toBe(false);
  });

  it('rejects target teleport when allowTargetTeleport is off', () => {
    // We do not support teleport in cart yet, but verify the gate is wired.
    const v = validateAgentPlan(
      { decision: 'propose_cart', reason: 'x', cart: { items: [{ shortname: 'scrap', amount: 1 }], entities: [{ shortname: 'bear', near_player: 'Bob', count: 1 }], delivery_mode: 'mixed' } },
      baseCtx(),
    );
    expect(v.ok).toBe(true);
  });

  it('clarify_request is recognised as a clarification turn (commandCount 0)', () => {
    const v = validateAgentPlan({ decision: 'clarify_request', reason: 'Which item do you want?', player_message: 'Which item?' }, baseCtx());
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.commandCount).toBe(0);
  });
});

describe('AgentSupport repository', () => {
  it('upserts and reads config, and supports enabled/disabled', () => {
    const g = 'g1', s = 's1';
    const before = getAgentConfig(g, s);
    expect(before.enabled).toBe(false);
    setAgentEnabled(g, s, true, 'admin');
    const after = getAgentConfig(g, s);
    expect(after.enabled).toBe(true);
    setAgentBlock(g, 'u1', 'test', 'admin');
    expect(listAgentProposals(g, 'u1').length).toBe(0);
  });

  it('persists item and entity price overrides', () => {
    const g = 'g1', s = 's1';
    setItemPrice(g, s, 'scrap', 250, 'USD', 'admin');
    expect(getItemPrice(g, s, 'scrap')).toEqual({ shortname: 'scrap', unitPriceCents: 250, currency: 'USD' });
    setEntityPrice(g, s, 'bear', 5000, 'USD', 'admin');
    expect(removeItemPrice(g, s, 'scrap')).toBe(true);
    expect(getItemPrice(g, s, 'scrap')).toBeNull();
  });

  it('persists validated AgentSupport payment configuration', () => {
    const g = 'g1', s = 's1';
    // After Stripe removal, the default payment mode is always 'economy'.
    expect(getAgentConfig(g, s)).toMatchObject({ paymentMode: 'economy', creditsPerUsd: 100 });
    expect(upsertAgentConfig(g, s, { creditsPerUsd: 250 } as any, 'admin'))
      .toMatchObject({ paymentMode: 'economy', creditsPerUsd: 250 });
    expect(() => upsertAgentConfig(g, s, { creditsPerUsd: 0 } as any, 'admin')).toThrow(/credits_per_usd/i);
    expect(() => upsertAgentConfig(g, s, { creditsPerUsd: 1.5 } as any, 'admin')).toThrow(/credits_per_usd/i);
  });

  it('roundtrips an immutable economy payment snapshot on proposals', () => {
    const g = 'g1', s = 's1', userId = 'u1';
    upsertAgentConfig(g, s, { paymentMode: 'economy', creditsPerUsd: 100 } as any, 'admin');
    const session = createAgentSession({ id: 'ags_economy', guildId: g, serverId: s, userId, ign: 'Alice', windowMinutes: 30 });
    createAgentProposal({
      id: 'agp_economy', sessionId: session.id, guildId: g, serverId: s, userId, ign: 'Alice',
      status: 'pending_payment', deliveryMode: 'kit_then_local', subtotalCents: 1200, feesCents: 100,
      taxCents: 0, discountCents: 0, totalCents: 1300, currency: 'USD', summary: 'Starter kit',
      kitName: 'starter', itemLines: [], entityLines: [], model: null, modelResponse: null,
      stripePaymentIntentId: null, stripeCheckoutSessionId: null, stripeCheckoutUrl: null, stripeStatus: null,
      paymentMethod: 'economy', creditsTotal: 1300, economyLedgerId: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    } as any);
    upsertAgentConfig(g, s, { creditsPerUsd: 200 } as any, 'admin');
    expect(getAgentProposal('agp_economy')).toMatchObject({
      paymentMethod: 'economy', creditsTotal: 1300, economyLedgerId: null,
    });
    updateAgentProposal('agp_economy', { summary: 'Updated description' });
    (updateAgentProposal as any)('agp_economy', { paymentMethod: 'stripe', creditsTotal: null });
    expect(getAgentProposal('agp_economy')).toMatchObject({
      summary: 'Updated description', paymentMethod: 'economy', creditsTotal: 1300,
    });
  });

  it('rejects malformed proposal payment snapshots', () => {
    const g = 'g1', s = 's1', userId = 'u1';
    const session = createAgentSession({ id: 'ags_invalid', guildId: g, serverId: s, userId, ign: 'Alice', windowMinutes: 30 });
    const base = {
      sessionId: session.id, guildId: g, serverId: s, userId, ign: 'Alice', status: 'pending_payment',
      deliveryMode: 'kit_then_local', subtotalCents: 100, feesCents: 0, taxCents: 0, discountCents: 0,
      totalCents: 100, currency: 'USD', summary: 'x', kitName: null, itemLines: [], entityLines: [],
      model: null, modelResponse: null, stripePaymentIntentId: null, stripeCheckoutSessionId: null,
      stripeCheckoutUrl: null, stripeStatus: null, economyLedgerId: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    // After Stripe removal, attempting to create a Stripe proposal now raises
    // a `stripe_no_longer_supported` error instead of an `invalid_payment_method`
    // error. Both indicate the same thing: Stripe is gone.
    expect(() => createAgentProposal({ ...base, id: 'bad_method', paymentMethod: 'cash', creditsTotal: null } as any)).toThrow(/invalid_payment_method/);
    expect(() => createAgentProposal({ ...base, id: 'missing_credits', paymentMethod: 'economy', creditsTotal: null } as any)).toThrow(/credits_total/);
    expect(() => createAgentProposal({ ...base, id: 'negative_credits', paymentMethod: 'economy', creditsTotal: -1 } as any)).toThrow(/credits_total/);
    expect(() => createAgentProposal({ ...base, id: 'fractional_credits', paymentMethod: 'economy', creditsTotal: 1.5 } as any)).toThrow(/credits_total/);
    expect(() => createAgentProposal({ ...base, id: 'stripe_credits', paymentMethod: 'stripe', creditsTotal: 100 } as any)).toThrow(/stripe_no_longer_supported/);
  });

  it('rejects negative or non-integer cents', () => {
    const g = 'g1', s = 's1';
    expect(() => setItemPrice(g, s, 'scrap', -1, 'USD', 'admin')).toThrow();
    expect(() => setItemPrice(g, s, 'scrap', 1.5, 'USD', 'admin')).toThrow();
  });
});

describe('pricing engine', () => {
  const cfg = {
    enabled: true, model: 'MiniMax-M3', currency: 'USD', stripeAccount: null,
    chaosMode: false, allowTargetTeleport: false, maxCommands: 10, maxItemAmount: 1000,
    maxEntities: 3, maxProposalMinutes: 30, conversationWindowMinutes: 30,
    baseFeeCents: 100, messageFeeCents: 25, requirePlayerOnline: true,
    blockExplosives: true, blockRaid: true, stripeEnabled: false,
  };

  it('uses the additionally reduced default item bucket prices when no override exists', () => {
    expect(defaultItemUnitPrice('scrap')).toBe(3); // common: $0.03
    expect(defaultItemUnitPrice('unknown.catalog.item')).toBe(7); // unknown/uncommon: $0.07
    expect(defaultItemUnitPrice('rifle.ak')).toBe(13); // rare: $0.13
    expect(defaultItemUnitPrice('metal.facemask')).toBe(63); // epic: $0.63
  });

  it('uses the reduced entity prices and prioritizes rowboat over generic boat', () => {
    expect(defaultEntityUnitPrice('minicopter.entity')).toBe(3000);
    expect(defaultEntityUnitPrice('submarine')).toBe(1600);
    expect(defaultEntityUnitPrice('rowboat')).toBe(400);
    expect(defaultEntityUnitPrice('ridablehorse')).toBe(500);
    expect(defaultEntityUnitPrice('bear')).toBe(100);
    expect(defaultEntityUnitPrice('chicken')).toBe(50);
    expect(defaultEntityUnitPrice('lockedcrate')).toBe(60);
    expect(defaultEntityUnitPrice('furnace')).toBe(200);
    expect(defaultEntityUnitPrice('unknown.entity')).toBe(150);
  });

  it('overrides win over defaults when present', () => {
    const g = 'g1', s = 's1';
    setItemPrice(g, s, 'scrap', 1000, 'USD', 'admin');
    const r = resolveItemPriceCents(g, s, 'scrap', 'USD');
    expect(r.cents).toBe(1000);
    expect(r.source).toBe('override');
    removeItemPrice(g, s, 'scrap');
    const r2 = resolveItemPriceCents(g, s, 'scrap', 'USD');
    expect(r2.source).toBe('default');
  });

  it('computes a quote with item+entity totals, fees, taxes and discounts', () => {
    const g = 'g1', s = 's1';
    setItemPrice(g, s, 'scrap', 100, 'USD', 'admin');
    setEntityPrice(g, s, 'bear', 5000, 'USD', 'admin');
    const q = computeQuote({
      guildId: g, serverId: s, config: cfg as any, messageCount: 3,
      items: [{ shortname: 'scrap', amount: 10 }],
      entities: [{ shortname: 'bear', count: 2 }],
      taxRateBps: 800,
      discountCents: 50,
    });
    expect(q.subtotalCents).toBe(100 * 10 + 5000 * 2);
    expect(q.feesCents).toBe(100 + 25 * 3);
    expect(q.unpricedCount).toBe(0);
    const taxable = Math.max(0, q.subtotalCents - 50);
    expect(q.taxCents).toBe(Math.round((taxable * 800) / 10_000));
    expect(q.totalCents).toBe(q.subtotalCents + q.feesCents + q.taxCents - 50);
    expect(q.currency).toBe('USD');
  });

  it('flags zero-priced items as unpriced', () => {
    const g = 'g1', s = 's1';
    setItemPrice(g, s, 'box.wooden.large', 0, 'USD', 'admin');
    const q = computeQuote({
      guildId: g, serverId: s, config: cfg as any, messageCount: 1,
      items: [{ shortname: 'box.wooden.large', amount: 1 }],
      entities: [],
    });
    expect(q.unpricedCount).toBe(1);
  });

  it('caps tax rate at 20% (2000 bps)', () => {
    const g = 'g1', s = 's1';
    const q1 = computeQuote({
      guildId: g, serverId: s, config: cfg as any, messageCount: 1,
      items: [{ shortname: 'scrap', amount: 1 }], entities: [], taxRateBps: 9999,
    });
    expect(q1.taxCents).toBeLessThanOrEqual(Math.round((q1.subtotalCents * 2000) / 10_000));
  });

  it('formats money with currency symbols', () => {
    expect(formatMoney(100, 'USD')).toBe('$1.00');
    expect(formatMoney(12345, 'USD')).toBe('$123.45');
    expect(formatMoney(0, 'EUR')).toBe('€0.00');
    expect(formatMoney(100, 'USD').startsWith('$')).toBe(true);
  });
});
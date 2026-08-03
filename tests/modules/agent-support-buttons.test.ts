import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { upsertServer } from '~/db/repositories/servers.js';
import {
  createAgentProposal,
  createAgentSession,
  getAgentProposal,
  upsertAgentConfig,
} from '~/db/repositories/agent-support.js';
import {
  buildAgentSupportProposalReply,
  handleAgentSupportAdjust,
  handleAgentSupportAdjustModal,
  handleAgentSupportClarify,
  handleAgentSupportCancel,
  handleAgentSupportPay,
} from '~/modules/agent-support/command.js';
import { AgentManager } from '~/modules/agent-support/manager.js';
import {
  findComponentHandler,
  findModalHandler,
  registerComponentHandler,
  registerModalHandler,
  _resetForTests,
} from '~/modules/interaction-handler-registry.js';

const TEST_DB = '/tmp/rb-agentsupport-buttons-test.sqlite';

function seedTenant(guildId: string, displayName: string): void {
  const db = new Database(TEST_DB);
  db.prepare(`INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES(?, ?)`).run(guildId, displayName);
  db.close();
}

function seedServer(guildId: string, id: string, label: string): void {
  upsertServer(guildId, { id, label, host: '1.2.3.4', port: 29415, password: 'x' });
}

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
  _resetForTests();
});

afterEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  vi.unstubAllGlobals();
});

function seedProposal(guildId = 'g1', serverId = 'main', userId = 'u1'): string {
  createAgentSession({ id: 'ags_x', guildId, serverId, userId, ign: 'Alice', windowMinutes: 30 });
  const now = new Date();
  const proposal = createAgentProposal({
    id: 'agp_x',
    sessionId: 'ags_x',
    guildId,
    serverId,
    userId,
    ign: 'Alice',
    status: 'pending_payment',
    deliveryMode: 'kit_then_local',
    subtotalCents: 500,
    feesCents: 100,
    taxCents: 0,
    discountCents: 0,
    totalCents: 600,
    currency: 'USD',
    summary: 'Test cart',
    kitName: 'AgentCart_x',
    itemLines: [{ shortname: 'scrap', amount: 5, unitPriceCents: 100 }],
    entityLines: [],
    model: 'MiniMax-M3',
    modelResponse: null,
    stripePaymentIntentId: null,
    stripeCheckoutSessionId: null,
    stripeCheckoutUrl: null,
    stripeStatus: null,
    paymentMethod: 'economy',
    creditsTotal: 600,
    expiresAt: new Date(now.getTime() + 30 * 60_000).toISOString(),
  });
  return proposal.id;
}

function fakeButtonInteraction(opts: { guildId: string | null; userId: string; customId: string; update?: any; reply?: any; editReply?: any; deferReply?: any; showModal?: any }) {
  const { guildId, userId, customId } = opts;
  const reply = opts.reply ?? vi.fn().mockResolvedValue(undefined);
  const editReply = opts.editReply ?? vi.fn().mockResolvedValue(undefined);
  const deferReply = opts.deferReply ?? vi.fn().mockResolvedValue(undefined);
  const update = opts.update ?? vi.fn().mockResolvedValue(undefined);
  const showModal = opts.showModal ?? vi.fn().mockResolvedValue(undefined);
  return {
    guildId,
    user: { id: userId },
    customId,
    reply,
    editReply,
    deferReply,
    update,
    showModal,
    isButton: () => true,
  } as any;
}

describe('interaction-handler-registry · longest-prefix + startsWith', () => {
  it('matches a colon-containing prefix like agentsupport:pay', () => {
    let called = 0;
    registerComponentHandler('agentsupport:pay', () => { called++; });
    const handler = findComponentHandler('agentsupport:pay:agp_abc');
    expect(handler).toBeDefined();
    handler!({} as any);
    expect(called).toBe(1);
  });

  it('picks the longest registered prefix when one is a prefix of another', () => {
    let general = 0; let specific = 0;
    registerComponentHandler('agentsupport', () => { general++; });
    registerComponentHandler('agentsupport:pay', () => { specific++; });
    const handler = findComponentHandler('agentsupport:pay:agp_abc');
    expect(handler).toBeDefined();
    handler!({} as any);
    expect(specific).toBe(1);
    expect(general).toBe(0);
  });

  it('matches a colon-containing modal prefix like agent_support:request', () => {
    let called = 0;
    registerModalHandler('agent_support:request', () => { called++; });
    const handler = findModalHandler('agent_support:request:main');
    expect(handler).toBeDefined();
    handler!({} as any);
    expect(called).toBe(1);
  });
});

describe('AgentSupport proposal adjustment', () => {
  it('renders Pay, Adjust order and Cancel buttons', () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const proposalId = seedProposal();
    const proposal = getAgentProposal(proposalId)!;
    const payload = buildAgentSupportProposalReply(proposal, 'Ready');
    const row = payload.components[0].toJSON() as any;
    expect(row.components.map((c: any) => c.label)).toEqual(['Pay with Credits', 'Adjust order', 'Cancel']);
    expect(row.components[1].custom_id).toBe(`agentsupport:adjust:${proposalId}`);
  });

  it('shows both USD and Credits for line items, subtotal, fees and total', () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    upsertAgentConfig('g1', 'main', { paymentMode: 'economy', creditsPerUsd: 100 }, 'admin');
    const proposalId = seedProposal();
    const proposal = getAgentProposal(proposalId)!;
    const payload = buildAgentSupportProposalReply(proposal, 'Ready');
    const embed = payload.embeds[0].toJSON();
    const fields = (embed.fields ?? []) as Array<{ name: string; value: string }>;
    const byName = Object.fromEntries(fields.map((f) => [f.name, f.value]));
    // Line: $0.10 (10 Credits)/u
    expect(byName['Items']).toContain('Credits');
    expect(byName['Items']).toContain('/u');
    // Subtotal/Fees: 600 Credits (≈ $5.00) and 100 Credits (≈ $1.00)
    expect(byName['Subtotal']).toMatch(/Credits/);
    expect(byName['Subtotal']).toMatch(/≈/);
    expect(byName['Fees']).toMatch(/Credits/);
    // Total: 700 Credits (≈ $6.00)
    expect(byName['Total']).toMatch(/\*\*\d+ Credits\*\*/);
    expect(byName['Total']).toMatch(/≈/);
  });

  it('opens an adjustment modal for the proposal owner', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const proposalId = seedProposal();
    const showModal = vi.fn().mockResolvedValue(undefined);
    const i = fakeButtonInteraction({ guildId: 'g1', userId: 'u1', customId: `agentsupport:adjust:${proposalId}`, showModal });
    await handleAgentSupportAdjust(i);
    expect(showModal).toHaveBeenCalledTimes(1);
    const modal = showModal.mock.calls[0][0].toJSON();
    expect(modal.custom_id).toBe(`agent_support:adjust:${proposalId}`);
    expect(modal.components[0].components[0].custom_id).toBe('adjustment');
  });

  it('rejects opening the adjustment modal for another user', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const proposalId = seedProposal();
    const i = fakeButtonInteraction({ guildId: 'g1', userId: 'u2', customId: `agentsupport:adjust:${proposalId}` });
    await handleAgentSupportAdjust(i);
    expect(i.showModal).not.toHaveBeenCalled();
    expect(i.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringMatching(/another user/i) }));
  });

  it('creates a replacement proposal and only then cancels the original', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const proposalId = seedProposal();
    const original = getAgentProposal(proposalId)!;
    const revised = {
      ...original,
      id: 'agp_revised',
      itemLines: [{ shortname: 'scrap', amount: 250, unitPriceCents: 3, lineTotalCents: 750, source: 'default' }],
      subtotalCents: 750,
      feesCents: 26,
      totalCents: 776,
    } as any;
    const sendUserTurn = vi.fn().mockResolvedValue({
      kind: 'proposal',
      proposal: revised,
      validated: { ok: true, playerMessage: 'Revised order ready.' },
    });
    const cancelProposal = vi.fn().mockReturnValue({ ok: true, proposal: original });
    const manager = { sendUserTurn, cancelProposal } as any;
    const editReply = vi.fn().mockResolvedValue(undefined);
    const i = {
      guildId: 'g1',
      user: { id: 'u1' },
      customId: `agent_support:adjust:${proposalId}`,
      fields: { getTextInputValue: () => 'Change the scrap amount to 250' },
      reply: vi.fn().mockResolvedValue(undefined),
      deferReply: vi.fn().mockResolvedValue(undefined),
      editReply,
    } as any;
    await handleAgentSupportAdjustModal(i, manager);
    expect(sendUserTurn).toHaveBeenCalledTimes(1);
    const request = sendUserTurn.mock.calls[0][4];
    expect(request).toMatch(/Current items: scrap x5/);
    expect(request).toMatch(/Change the scrap amount to 250/);
    expect(cancelProposal).toHaveBeenCalledWith(proposalId, 'u1');
    expect(editReply).toHaveBeenCalledTimes(1);
    const payload = editReply.mock.calls[0][0];
    expect(payload.embeds[0].data.title).toMatch(/Proposal ready/);
    expect(payload.components[0].toJSON().components[1].label).toBe('Adjust order');
  });

  it('keeps the original proposal active when revision generation is rejected', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const proposalId = seedProposal();
    const manager = {
      sendUserTurn: vi.fn().mockResolvedValue({ kind: 'rejected', code: 'unsafe', reason: 'Rejected adjustment.' }),
      cancelProposal: vi.fn(),
    } as any;
    const editReply = vi.fn().mockResolvedValue(undefined);
    const i = {
      guildId: 'g1', user: { id: 'u1' }, customId: `agent_support:adjust:${proposalId}`,
      fields: { getTextInputValue: () => 'Add an unsafe item' },
      reply: vi.fn().mockResolvedValue(undefined), deferReply: vi.fn().mockResolvedValue(undefined), editReply,
    } as any;
    await handleAgentSupportAdjustModal(i, manager);
    expect(manager.cancelProposal).not.toHaveBeenCalled();
    expect(getAgentProposal(proposalId)?.status).toBe('pending_payment');
    expect(editReply.mock.calls[0][0].embeds[0].data.description).toMatch(/original proposal remains active/i);
  });
});

describe('handleAgentSupportClarify', () => {
  function makeSession(userId = 'u1'): string {
    return createAgentSession({ id: `ags_clr_${Math.random().toString(36).slice(2)}`, guildId: 'g1', serverId: 'main', userId, ign: 'Alice', windowMinutes: 30 }).id;
  }

  it('opens a modal pre-bound to the session id for the proposal owner', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const sessionId = makeSession();
    const showModal = vi.fn().mockResolvedValue(undefined);
    const i = fakeButtonInteraction({ guildId: 'g1', userId: 'u1', customId: `agentsupport:clarify:${sessionId}`, showModal });
    await handleAgentSupportClarify(i);
    expect(showModal).toHaveBeenCalledTimes(1);
    const modal = showModal.mock.calls[0][0].toJSON();
    expect(modal.custom_id).toBe(`agent_support:clarify:${sessionId}`);
    expect(modal.title).toMatch(/Continue conversation/i);
  });

  it('rejects a click from another user', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const sessionId = makeSession('u_owner');
    const showModal = vi.fn().mockResolvedValue(undefined);
    const reply = vi.fn().mockResolvedValue(undefined);
    const i = fakeButtonInteraction({ guildId: 'g1', userId: 'u_attacker', customId: `agentsupport:clarify:${sessionId}`, showModal, reply });
    await handleAgentSupportClarify(i);
    expect(showModal).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(reply.mock.calls[0][0])).toMatch(/another user/i);
  });

  it('rejects when the session does not exist', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const showModal = vi.fn().mockResolvedValue(undefined);
    const reply = vi.fn().mockResolvedValue(undefined);
    const i = fakeButtonInteraction({ guildId: 'g1', userId: 'u1', customId: `agentsupport:clarify:does_not_exist`, showModal, reply });
    await handleAgentSupportClarify(i);
    expect(showModal).not.toHaveBeenCalled();
    expect(JSON.stringify(reply.mock.calls[0][0])).toMatch(/expired/i);
  });
});

describe('handleAgentSupportCancel', () => {
  it('cancels a pending_payment proposal and edits the source message with a confirmation', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const proposalId = seedProposal('g1', 'main', 'u1');
    const update = vi.fn().mockResolvedValue(undefined);
    const reply = vi.fn().mockResolvedValue(undefined);
    const i = fakeButtonInteraction({ guildId: 'g1', userId: 'u1', customId: `agentsupport:cancel:${proposalId}`, update, reply });
    const manager = new AgentManager();
    await handleAgentSupportCancel(i, manager);
    expect(getAgentProposal(proposalId)?.status).toBe('cancelled');
    expect(update).toHaveBeenCalledTimes(1);
    const [payload] = update.mock.calls[0];
    expect(payload.embeds[0].data.title).toMatch(/cancelled/i);
    expect(payload.components).toEqual([]);
    expect(reply).not.toHaveBeenCalled();
  });

  it('rejects a cancel from a different user', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const proposalId = seedProposal('g1', 'main', 'u1');
    const i = fakeButtonInteraction({ guildId: 'g1', userId: 'u2', customId: `agentsupport:cancel:${proposalId}` });
    const manager = new AgentManager();
    await handleAgentSupportCancel(i, manager);
    expect(getAgentProposal(proposalId)?.status).toBe('pending_payment');
    expect(i.reply).toHaveBeenCalledTimes(1);
    const [payload] = i.reply.mock.calls[0];
    expect(payload.content).toMatch(/another user/i);
  });

  it('rejects a cancel when the proposal is not in pending_payment', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const proposalId = seedProposal('g1', 'main', 'u1');
    getDatabase().prepare(`UPDATE agentsupport_proposals SET status='paid' WHERE id=?`).run(proposalId);
    const i = fakeButtonInteraction({ guildId: 'g1', userId: 'u1', customId: `agentsupport:cancel:${proposalId}` });
    const manager = new AgentManager();
    await handleAgentSupportCancel(i, manager);
    expect(getAgentProposal(proposalId)?.status).toBe('paid');
    expect(i.reply).toHaveBeenCalledTimes(1);
    const [payload] = i.reply.mock.calls[0];
    expect(payload.content).toMatch(/cannot be cancelled/i);
  });
});

describe('handleAgentSupportPay', () => {
  it('charges the Economy wallet when the player has enough Credits', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    upsertAgentConfig('g1', 'main', { paymentMode: 'economy', creditsPerUsd: 100 }, 'admin');
    // Seed a wallet, a linked IGN, and a paid proposal so the refund path works.
    getDatabase().prepare(`INSERT OR IGNORE INTO tenants(guild_id, display_name) VALUES('g1', 'G')`).run();
    getDatabase().prepare(`INSERT OR IGNORE INTO servers(id, guild_id, label, host, port, password) VALUES('main','g1','Main Server','127.0.0.1',28016,'pw')`).run();
    getDatabase().prepare(`INSERT INTO linked_accounts(guild_id, server_id, discord_id, discord_tag, ingame_name, platform) VALUES('g1', 'main', 'u1', 'u1#0001', 'Alice', 'xbox')`).run();
    getDatabase().prepare(`INSERT INTO economy_wallets(guild_id, server_id, discord_id, ingame_name, balance) VALUES('g1', 'main', 'u1', 'Alice', 1000)`).run();
    const proposalId = seedProposal('g1', 'main', 'u1');
    // Mark the proposal as still pending_payment so the Economy charge runs.
    getDatabase().prepare(`UPDATE agentsupport_proposals SET credits_total=500 WHERE id=?`).run(proposalId);
    const i = fakeButtonInteraction({ guildId: 'g1', userId: 'u1', customId: `agentsupport:pay:${proposalId}` });
    const manager = new AgentManager();
    await handleAgentSupportPay(i, manager);
    expect(i.deferReply).toHaveBeenCalledTimes(1);
    expect(i.editReply).toHaveBeenCalledTimes(1);
    const [payload] = i.editReply.mock.calls[0] as any;
    expect(payload.embeds[0].data.title).toMatch(/Credits charged/i);
  });

  it('rejects the pay button from a different user', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const proposalId = seedProposal('g1', 'main', 'u1');
    const i = fakeButtonInteraction({ guildId: 'g1', userId: 'u2', customId: `agentsupport:pay:${proposalId}` });
    const manager = new AgentManager();
    await handleAgentSupportPay(i, manager);
    expect(i.reply).toHaveBeenCalledTimes(1);
    const [payload] = i.reply.mock.calls[0];
    expect(payload.content).toMatch(/another user/i);
  });

  it('rejects pay on a proposal that is not pending_payment', async () => {
    seedTenant('g1', 'Test Guild');
    seedServer('g1', 'main', 'Main Server');
    const proposalId = seedProposal('g1', 'main', 'u1');
    getDatabase().prepare(`UPDATE agentsupport_proposals SET status='cancelled' WHERE id=?`).run(proposalId);
    const i = fakeButtonInteraction({ guildId: 'g1', userId: 'u1', customId: `agentsupport:pay:${proposalId}` });
    const manager = new AgentManager();
    await handleAgentSupportPay(i, manager);
    expect(i.reply).toHaveBeenCalledTimes(1);
    const [payload] = i.reply.mock.calls[0];
    expect(payload.content).toMatch(/nothing to pay/i);
  });
});

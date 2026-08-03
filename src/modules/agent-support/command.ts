import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, SlashCommandBuilder, TextInputBuilder, TextInputStyle, type AutocompleteInteraction, type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction } from 'discord.js';
import { AgentManager } from './manager.js';
import { formatMoney } from './pricing.js';
import { getAgentConfig, getAgentProposal, getAgentSession, listAgentProposals, type AgentProposal } from '../../db/repositories/agent-support.js';
import { listServers } from '../../db/repositories/servers.js';

/**
 * Convert a USD amount in cents to Credits using the guild's conversion
 * rate. Rounded down to avoid overcharging players (the wallet balance
 * check rejects insufficient balance anyway).
 */
function centsToCredits(cents: number, creditsPerUsd: number): number {
  if (!Number.isFinite(cents) || cents <= 0) return 0;
  return Math.floor((cents * creditsPerUsd) / 100);
}

/**
 * Render a price for an AgentSupport line. Since the bot pays with Credits
 * but prices originate in cents, we show both: the USD reference plus the
 * actual Credits the player will be charged.
 */
function formatLinePrice(cents: number, currency: string, creditsPerUsd: number): string {
  const credits = centsToCredits(cents, creditsPerUsd);
  return `${formatMoney(cents, currency)} (${credits} Credits)`;
}

export const agentSupportCommandData = new SlashCommandBuilder()
  .setName('agentsupport')
  .setDescription('Talk to the AgentSupport shopping assistant')
  .addSubcommand((s) =>
    s.setName('start').setDescription('Open a new AgentSupport session').addStringOption((o) =>
      o.setName('server').setDescription('Rust server').setRequired(true).setAutocomplete(true),
    ),
  )
  .addSubcommand((s) =>
    s
      .setName('cancel')
      .setDescription('Cancel the current AgentSupport session')
      .addStringOption((o) => o.setName('server').setDescription('Rust server (optional; auto-detected from your active session)').setRequired(false).setAutocomplete(true)),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setDescription('View your active AgentSupport session')
      .addStringOption((o) => o.setName('server').setDescription('Rust server (optional; auto-detected from your active session)').setRequired(false).setAutocomplete(true)),
  )
  .addSubcommand((s) =>
    s
      .setName('checkout')
      .setDescription('Pay the latest pending proposal with Credits')
      .addStringOption((o) => o.setName('server').setDescription('Rust server (optional; auto-detected from your pending proposal)').setRequired(false).setAutocomplete(true))
      .addStringOption((o) => o.setName('proposal_id').setDescription('Proposal id (defaults to your latest pending proposal on the selected server)').setRequired(false)),
  )
  .addSubcommand((s) =>
    s
      .setName('history')
      .setDescription('View your recent proposals')
      .addStringOption((o) => o.setName('server').setDescription('Rust server (optional; defaults to all servers)').setRequired(false).setAutocomplete(true))
      .addIntegerOption((o) => o.setName('limit').setDescription('Maximum proposals to show').setRequired(false).setMinValue(1).setMaxValue(10)),
  )
  .toJSON();

export const agentSupportRequestModalId = 'agent_support:request';
export const agentSupportAdjustModalId = 'agent_support:adjust';
export const agentSupportClarifyModalId = 'agent_support:clarify';

/**
 * Autocomplete handler for /agentsupport. Currently only the `server` option
 * (used by the `start` subcommand) is autocompleted. Suggestions are filtered
 * by the operator's typed value against `id` and `label` (case-insensitive),
 * capped at 25 entries to stay within Discord's limits. AgentsSupport-enabled
 * servers are surfaced first so the operator doesn't accidentally pick a server
 * that doesn't have the module turned on.
 */
export async function agentSupportAutocomplete(i: AutocompleteInteraction): Promise<void> {
  const guildId = i.guildId ?? '';
  const focused = i.options.getFocused(true);
  const q = String(focused.value).toLowerCase();
  if (focused.name === 'server') {
    const all = listServers(guildId);
    const filtered = all
      .filter((s) => `${s.id} ${s.label}`.toLowerCase().includes(q))
      .slice(0, 25)
      .map((s) => ({ name: `${s.label} (${s.id})`.slice(0, 100), value: s.id }));
    return i.respond(filtered);
  }
  return i.respond([]);
}

export function buildAgentSupportRequestModal(sessionId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`${agentSupportRequestModalId}:${sessionId}`)
    .setTitle('AgentSupport · What do you need?')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('request')
          .setLabel('Describe the items or entities you want')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('e.g. agent: 500 scrap, 2 large wood boxes, and a bear near me')
          .setRequired(true)
          .setMaxLength(600),
      ),
    );
}

function briefEmbed(title: string, body: string, color: number): EmbedBuilder {
  return new EmbedBuilder().setTitle(title).setColor(color).setDescription(body.slice(0, 1800)).setTimestamp();
}

export function buildEconomyPaymentReply(result: import('../../db/repositories/agent-support-economy.js').EconomyProposalPaymentResult): EmbedBuilder {
  switch (result.kind) {
    case 'paid': {
      const embed = briefEmbed('AgentSupport · Credits charged', `Charged **${result.charged} Credits** from your wallet. New balance: **${result.balanceAfter} Credits**.`, 0x55cc55)
        .addFields(
          { name: 'Proposal', value: `\`${result.proposal.id}\``, inline: true },
          { name: 'Charged', value: `${result.charged} Credits`, inline: true },
          { name: 'Balance', value: `${result.balanceAfter} Credits`, inline: true },
        );
      return embed;
    }
    case 'already_paid':
      return briefEmbed('AgentSupport · Already paid', `This proposal is already paid. Current balance: **${result.balanceAfter} Credits**. Fulfillment is queued or in progress.`, 0xffaa00);
    case 'insufficient_balance':
      return briefEmbed('AgentSupport · Not enough Credits', `You need **${result.required} Credits** but only have **${result.available} Credits**. Earn more Credits with PvP kills or ask an admin.`, 0xcc5555);
    case 'rate_limited':
      return briefEmbed('AgentSupport · Too soon', `Wait **${result.retryAfterSeconds}s** before paying another proposal with Credits. This cooldown prevents farming.`, 0xffaa00);
    case 'daily_cap_exceeded':
      return briefEmbed('AgentSupport · Daily cap reached', `You've spent **${result.spent} Credits** today out of a **${result.cap} Credits** cap. Try a smaller order or wait until tomorrow.`, 0xcc5555);
    case 'account_not_linked':
      return briefEmbed('AgentSupport · Link your Rust account', 'Use `/link create` to link your Discord with your in-game name, then try again.', 0xcc5555);
    case 'expired':
      return briefEmbed('AgentSupport · Proposal expired', 'Run `/agentsupport start` to generate a fresh proposal.', 0xcc5555);
    case 'wrong_payment_method':
      return briefEmbed('AgentSupport · Legacy proposal', 'This proposal predates the Economy-only update and cannot be paid through the bot. Ask an admin for help.', 0xcc5555);
    case 'wrong_owner':
      return briefEmbed('AgentSupport · Wrong user', 'Only the proposal owner can pay this order.', 0xcc5555);
    case 'not_pending':
      return briefEmbed('AgentSupport · Not pending', `Proposal status is \`${result.status}\`; nothing to charge.`, 0xcc5555);
    case 'not_found':
      return briefEmbed('AgentSupport · Proposal not found', 'The proposal could not be located. Generate a new one with `/agentsupport start`.', 0xcc5555);
    default:
      return briefEmbed('AgentSupport · Unable to pay', 'An unexpected error occurred. Please try again or contact an admin.', 0xcc5555);
  }
}
export async function handleAgentSupport(i: ChatInputCommandInteraction, manager: AgentManager): Promise<void> {
  const sub = i.options.getSubcommand();
  const guildId = i.guildId;
  // Issue 5: the command must not silently run in DM. `start` requires a guild (modal flow), and the
  // other subcommands need a guildId to scope config + sessions. Reject explicitly.
  if (!guildId) {
    return void await i.reply({ content: 'This command can only be used inside a server.', ephemeral: true });
  }
  if (sub === 'start') {
    const serverId = i.options.getString('server', true);
    // Store the server id in the modal customId so the modal handler can
    // create the session with the correct (guild_id, server_id) pair.
    await i.showModal(buildAgentSupportRequestModal(serverId));
    return;
  }
  if (sub === 'cancel') {
    // Issue 1: resolve the right server before touching the manager. Without this, status()
    // would query the wrong (guild, empty-string) row and `getActiveAgentSession` would miss
    // sessions on servers other than the first one configured.
    const preferred = i.options.getString('server');
    const serverId = manager.resolveServerIdForUser(guildId, i.user.id, preferred);
    if (!serverId) return void await i.reply({ content: 'No AgentSupport session found. Use `/agentsupport start server:…` first.', ephemeral: true });
    const status = manager.status(guildId, serverId, i.user.id);
    if (!status.activeSession) return void await i.reply({ content: 'You have no active AgentSupport session on that server.', ephemeral: true });
    manager.cancelSession(status.activeSession.id);
    return void await i.reply({ content: `AgentSupport session on \`${serverId}\` cancelled.`, ephemeral: true });
  }
  if (sub === 'status') {
    const preferred = i.options.getString('server');
    const serverId = manager.resolveServerIdForUser(guildId, i.user.id, preferred);
    if (!serverId) {
      // No active session, no recent proposal, no single-server guild. Report cleanly.
      return void await i.reply({ content: 'AgentSupport · no active session. Use `/agentsupport start server:…` to open one.', ephemeral: true });
    }
    const status = manager.status(guildId, serverId, i.user.id);
    const cfg = status.config;
    if (!status.activeSession) {
      return void await i.reply({ content: `AgentSupport · \`${serverId}\` · **${cfg.enabled ? 'Enabled' : 'Disabled'}** · no active session.`, ephemeral: true });
    }
    return void await i.reply({ content: `AgentSupport · \`${serverId}\` · **${cfg.enabled ? 'Enabled' : 'Disabled'}** · session \`${status.activeSession.id}\` · state **${status.activeSession.state}**`, ephemeral: true });
  }
  if (sub === 'checkout') {
    await i.deferReply({ ephemeral: true });
    let proposalId = i.options.getString('proposal_id');
    const preferred = i.options.getString('server');
    const serverId = manager.resolveServerIdForUser(guildId, i.user.id, preferred);
    if (!proposalId) {
      if (!serverId) return void await i.editReply('No pending proposal found. Use `/agentsupport start server:…` first.');
      const latest = listAgentProposals(guildId, i.user.id, 10, serverId).find((p) => p.status === 'pending_payment');
      proposalId = latest?.id ?? null;
    }
    if (!proposalId) return void await i.editReply('No pending proposal found. Use `/agentsupport start server:…` first.');
    const target = getAgentProposal(proposalId);
    if (!target) return void await i.editReply('Proposal not found.');
    if (target.userId !== i.user.id) return void await i.editReply('This proposal belongs to another user.');
    if (target.status !== 'pending_payment') return void await i.editReply(`This proposal is \`${target.status}\`; nothing to pay.`);
    if (target.paymentMethod !== 'economy') {
      return void await i.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle('AgentSupport · Payment unavailable')
            .setColor(0xcc5555)
            .setDescription('This proposal uses a payment method that is no longer supported. Please contact an admin.'),
        ],
      });
    }
    const result = await manager.startEconomyCheckout(i.user.id, proposalId);
    return void await i.editReply({ embeds: [buildEconomyPaymentReply(result)] });
  }
  if (sub === 'history') {
    await i.deferReply({ ephemeral: true });
    const limit = Math.max(1, Math.min(10, i.options.getInteger('limit') ?? 5));
    // Issue 1 (light): let the operator scope their history to a specific server when the guild has several.
    const preferred = i.options.getString('server');
    const serverId = preferred ?? null; // null = all servers (preserves existing behavior)
    const rows = listAgentProposals(guildId, i.user.id, limit, serverId);
    if (!rows.length) return void await i.editReply('You have no proposals yet.');
    const embed = new EmbedBuilder().setTitle('AgentSupport · History').setColor(0x55aaff);
    embed.setDescription(rows.map((p) => `\`${p.id}\` · ${p.serverId} · ${p.status} · ${formatMoney(p.totalCents, p.currency)} · ${new Date(p.createdAt).toLocaleString()}`).join('\n'));
    return void await i.editReply({ embeds: [embed] });
  }
  return void await i.reply({ content: 'Unknown AgentSupport subcommand.', ephemeral: true });
}

export function buildAgentSupportProposalReply(proposal: AgentProposal, playerMessage?: string) {
  const cfg = getAgentConfig(proposal.guildId, proposal.serverId);
  const creditsPerUsd = cfg.creditsPerUsd;
  const itemSummary = proposal.itemLines.length
    ? proposal.itemLines.map((l) => `\`${l.shortname}\` ×${l.amount} — ${formatLinePrice((l as any).unitPriceCents ?? 0, proposal.currency, creditsPerUsd)}/u`).join('\n')
    : '_(none)_';
  const entitySummary = proposal.entityLines.length
    ? proposal.entityLines.map((l) => `\`${l.shortname}\` ×${l.count} — ${formatLinePrice((l as any).unitPriceCents ?? 0, proposal.currency, creditsPerUsd)}/u`).join('\n')
    : '_(none)_';
  const minutesLeft = Math.max(0, Math.ceil((new Date(proposal.expiresAt).getTime() - Date.now()) / 60_000));
  const subtotalCredits = centsToCredits(proposal.subtotalCents, creditsPerUsd);
  const feesCredits = centsToCredits(proposal.feesCents, creditsPerUsd);
  const totalLine = proposal.paymentMethod === 'economy'
    ? `**${proposal.creditsTotal ?? 0} Credits** _(≈ ${formatMoney(proposal.totalCents, proposal.currency)})_`
    : formatMoney(proposal.totalCents, proposal.currency);
  const payLabel = proposal.paymentMethod === 'economy' ? 'Pay with Credits' : 'Pay with Stripe';
  const payEmoji = proposal.paymentMethod === 'economy' ? '🪙' : '💳';
  const embed = new EmbedBuilder()
    .setTitle('AgentSupport · Proposal ready')
    .setColor(0xaa66ff)
    .setDescription(`Click **${payLabel}** to continue, or **Adjust order** to request changes. The proposal expires in ${minutesLeft} min.`)
    .addFields(
      { name: 'Items', value: itemSummary, inline: false },
      { name: 'Entities', value: entitySummary, inline: false },
      { name: 'Subtotal', value: `${subtotalCredits} Credits _(≈ ${formatMoney(proposal.subtotalCents, proposal.currency)})_`, inline: true },
      { name: 'Fees', value: `${feesCredits} Credits _(≈ ${formatMoney(proposal.feesCents, proposal.currency)})_`, inline: true },
      { name: 'Total', value: totalLine, inline: true },
      { name: 'Delivery', value: `${proposal.deliveryMode} · kit: ${proposal.kitName ?? 'n/a'}`, inline: false },
      { name: 'Expires', value: `<t:${Math.floor(new Date(proposal.expiresAt).getTime() / 1000)}:R>`, inline: true },
    );
  if (playerMessage) embed.addFields({ name: 'Notes', value: playerMessage.slice(0, 800), inline: false });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`agentsupport:pay:${proposal.id}`)
      .setLabel(payLabel)
      .setEmoji(payEmoji)
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`agentsupport:adjust:${proposal.id}`)
      .setLabel('Adjust order')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`agentsupport:cancel:${proposal.id}`)
      .setLabel('Cancel')
      .setEmoji('🗑️')
      .setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

export async function handleAgentSupportModal(i: ModalSubmitInteraction, manager: AgentManager): Promise<void> {
  // CustomId format: "agent_support:request:<serverId>" (serverId may contain colons)
  const parts = i.customId.split(':');
  // parts[0] = "agent_support", parts[1] = "request", parts[2..] = serverId
  const serverId = parts.slice(2).join(':') || '';
  const request = i.fields.getTextInputValue('request').trim();
  // Issue 5: the modal is only ever shown via `/agentsupport start` (guild context), but guard
  // defensively against a stray DM modal so we never call sendUserTurn with an empty guild.
  const guildId = i.guildId;
  if (!guildId) return void await i.reply({ content: 'This command can only be used inside a server.', ephemeral: true });
  if (!request) return void await i.reply({ content: 'Please describe your request.', ephemeral: true });
  if (!serverId) return void await i.reply({ content: 'Missing server id; please re-run /agentsupport start.', ephemeral: true });
  await i.deferReply({ ephemeral: true });
  const result = await manager.sendUserTurn(guildId, serverId, i.user.id, i.user.username, request);
  if (result.kind === 'disabled') return void await i.editReply('AgentSupport is disabled on this server.');
  if (result.kind === 'blocked') return void await i.editReply('You are blocked from AgentSupport.');
  if (result.kind === 'rate_limited') return void await i.editReply(`Slow down. Try again in ${result.retryAfterSeconds}s.`);
  if (result.kind === 'clarify') {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`agentsupport:clarify:${result.session.id}`)
        .setLabel('Reply with more details')
        .setEmoji('💬')
        .setStyle(ButtonStyle.Primary),
    );
    return void await i.editReply({ embeds: [briefEmbed('AgentSupport · Clarify', result.message, 0xffaa00)], components: [row] });
  }
  if (result.kind === 'rejected') return void await i.editReply({ embeds: [briefEmbed(`AgentSupport · ${result.code}`, result.reason, 0xff5555)] });
  if (result.kind === 'proposal') {
    const playerMessage = result.validated.ok ? result.validated.playerMessage : result.validated.reason;
    return void await i.editReply(buildAgentSupportProposalReply(result.proposal, playerMessage));
  }
  return void await i.editReply('No response.');
}

/** Open the adjustment form for an unpaid proposal. */
export async function handleAgentSupportAdjust(i: ButtonInteraction): Promise<void> {
  const proposalId = i.customId.split(':').slice(2).join(':');
  if (!proposalId) return void await i.reply({ content: 'Invalid button payload.', ephemeral: true });
  const proposal = getAgentProposal(proposalId);
  if (!proposal) return void await i.reply({ content: 'Proposal not found.', ephemeral: true });
  if (proposal.userId !== i.user.id) return void await i.reply({ content: 'This proposal belongs to another user.', ephemeral: true });
  if (proposal.status !== 'pending_payment') {
    return void await i.reply({ content: `This proposal is \`${proposal.status}\`; it can no longer be adjusted.`, ephemeral: true });
  }
  const modal = new ModalBuilder()
    .setCustomId(`${agentSupportAdjustModalId}:${proposalId}`)
    .setTitle('AgentSupport · Adjust order')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('adjustment')
          .setLabel('What should be changed?')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('e.g. Change 500 scrap to 250 and add one rowboat')
          .setRequired(true)
          .setMaxLength(600),
      ),
    );
  await i.showModal(modal);
}

/** Process an adjustment request and replace the old proposal only after a revised one exists. */
export async function handleAgentSupportAdjustModal(i: ModalSubmitInteraction, manager: AgentManager): Promise<void> {
  const proposalId = i.customId.split(':').slice(2).join(':');
  const adjustment = i.fields.getTextInputValue('adjustment').trim();
  const proposal = getAgentProposal(proposalId);
  if (!proposal) return void await i.reply({ content: 'Proposal not found.', ephemeral: true });
  if (proposal.userId !== i.user.id) return void await i.reply({ content: 'This proposal belongs to another user.', ephemeral: true });
  if (proposal.status !== 'pending_payment') {
    return void await i.reply({ content: `This proposal is \`${proposal.status}\`; it can no longer be adjusted.`, ephemeral: true });
  }
  if (!adjustment) return void await i.reply({ content: 'Please describe the adjustment.', ephemeral: true });
  if (!i.guildId || i.guildId !== proposal.guildId) {
    return void await i.reply({ content: 'This adjustment must be submitted in the original server.', ephemeral: true });
  }

  const currentItems = proposal.itemLines.length
    ? proposal.itemLines.map((l) => `${l.shortname} x${l.amount}`).join(', ')
    : '(none)';
  const currentEntities = proposal.entityLines.length
    ? proposal.entityLines.map((l) => `${l.shortname} x${l.count}`).join(', ')
    : '(none)';
  const request = [
    'Revise the existing AgentSupport order. Return a complete replacement proposal, not only the delta.',
    `Current items: ${currentItems}.`,
    `Current entities: ${currentEntities}.`,
    `Requested adjustment: ${adjustment}`,
  ].join('\n');

  await i.deferReply({ ephemeral: true });
  const result = await manager.sendUserTurn(proposal.guildId, proposal.serverId, proposal.userId, proposal.ign, request);
  if (result.kind === 'disabled') return void await i.editReply('AgentSupport is disabled on this server. The original proposal remains active.');
  if (result.kind === 'blocked') return void await i.editReply('You are blocked from AgentSupport. The original proposal remains active.');
  if (result.kind === 'rate_limited') return void await i.editReply(`Slow down. Try again in ${result.retryAfterSeconds}s. The original proposal remains active.`);
  if (result.kind === 'clarify') return void await i.editReply({ embeds: [briefEmbed('AgentSupport · Clarify adjustment', `${result.message}\n\nThe original proposal remains active.`, 0xffaa00)] });
  if (result.kind === 'rejected') return void await i.editReply({ embeds: [briefEmbed(`AgentSupport · ${result.code}`, `${result.reason}\n\nThe original proposal remains active.`, 0xff5555)] });
  if (result.kind !== 'proposal') return void await i.editReply('No revised proposal was generated. The original proposal remains active.');

  const cancelled = manager.cancelProposal(proposal.id, i.user.id);
  if (!cancelled.ok) {
    // A concurrent payment/status change won the race. Discard the newly generated revision
    // rather than leaving two payable proposals active.
    manager.cancelProposal(result.proposal.id, i.user.id);
    return void await i.editReply(`The original proposal changed state while the adjustment was being generated (${cancelled.reason}). The revision was discarded.`);
  }
  const playerMessage = result.validated.ok ? result.validated.playerMessage : result.validated.reason;
  return void await i.editReply(buildAgentSupportProposalReply(result.proposal, playerMessage));
}

/**
 * Button handler for `agentsupport:clarify:<sessionId>`. Called when the user clicks the
 * "Reply with more details" button on a clarify embed. Opens a modal pre-bound to the
 * session so the assistant can resume the conversation with full context.
 */
export async function handleAgentSupportClarify(i: ButtonInteraction): Promise<void> {
  const sessionId = i.customId.split(':').slice(2).join(':');
  if (!sessionId) return void await i.reply({ content: 'Invalid button payload.', ephemeral: true });
  const session = getAgentSession(sessionId);
  if (!session) {
    return void await i.reply({ content: 'This conversation has expired. Run `/agentsupport start` again.', ephemeral: true });
  }
  if (session.userId !== i.user.id) {
    return void await i.reply({ content: 'This conversation belongs to another user.', ephemeral: true });
  }
  if (!i.guildId || i.guildId !== session.guildId) {
    return void await i.reply({ content: 'This reply must be sent in the original server.', ephemeral: true });
  }
  // Only allow continuing while the session is still in the "collecting"
  // state. Once it advances to proposed / awaiting_payment / paid, the user
  // should interact with the proposal directly, not the chat.
  if (session.state !== 'collecting') {
    return void await i.reply({
      content: `This conversation already moved to state \`${session.state}\`. Use the proposal buttons instead.`,
      ephemeral: true,
    });
  }
  const modal = new ModalBuilder()
    .setCustomId(`${agentSupportClarifyModalId}:${sessionId}`)
    .setTitle('AgentSupport · Continue conversation')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('clarification')
          .setLabel('Add more detail for the assistant')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('e.g. I want 500 wood instead of scrap, and one rowboat for the team.')
          .setRequired(true)
          .setMaxLength(800),
      ),
    );
  await i.showModal(modal);
}

/** Modal handler for the clarify reply; re-enters sendUserTurn with the previous session context. */
export async function handleAgentSupportClarifyModal(i: ModalSubmitInteraction, manager: AgentManager): Promise<void> {
  // CustomId format: "agent_support:clarify:<sessionId>"
  const sessionId = i.customId.split(':').slice(2).join(':');
  const clarification = i.fields.getTextInputValue('clarification').trim();
  const session = sessionId ? getAgentSession(sessionId) : null;
  if (!session) {
    return void await i.reply({ content: 'This conversation has expired. Run `/agentsupport start` again.', ephemeral: true });
  }
  if (session.userId !== i.user.id) {
    return void await i.reply({ content: 'This conversation belongs to another user.', ephemeral: true });
  }
  if (!i.guildId || i.guildId !== session.guildId) {
    return void await i.reply({ content: 'This reply must be sent in the original server.', ephemeral: true });
  }
  if (!clarification) return void await i.reply({ content: 'Please describe what you meant.', ephemeral: true });
  await i.deferReply({ ephemeral: true });
  // sendUserTurn looks up the active session by (guildId, serverId, userId);
  // because the previous turn left the session in `collecting`, it is reused
  // (no rotation) and the new turn inherits the prior conversation context.
  const result = await manager.sendUserTurn(session.guildId, session.serverId, i.user.id, session.ign, clarification);
  if (result.kind === 'disabled') return void await i.editReply('AgentSupport is disabled on this server.');
  if (result.kind === 'blocked') return void await i.editReply('You are blocked from AgentSupport.');
  if (result.kind === 'rate_limited') return void await i.editReply(`Slow down. Try again in ${result.retryAfterSeconds}s.`);
  if (result.kind === 'clarify') {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`agentsupport:clarify:${result.session.id}`)
        .setLabel('Reply with more details')
        .setEmoji('💬')
        .setStyle(ButtonStyle.Primary),
    );
    return void await i.editReply({ embeds: [briefEmbed('AgentSupport · Clarify', result.message, 0xffaa00)], components: [row] });
  }
  if (result.kind === 'rejected') return void await i.editReply({ embeds: [briefEmbed(`AgentSupport · ${result.code}`, result.reason, 0xff5555)] });
  if (result.kind === 'proposal') {
    const playerMessage = result.validated.ok ? result.validated.playerMessage : result.validated.reason;
    return void await i.editReply(buildAgentSupportProposalReply(result.proposal, playerMessage));
  }
  return void await i.editReply('No response.');
}

/**
 * Button handler for `agentsupport:pay:<proposalId>`. Called when the user clicks the
 * "Pay with Stripe" button on the proposal embed. Creates a Stripe Checkout Session
 * and replaces the buttons with a follow-up that links to the URL.
 *
 * Safety: the proposal must belong to the same user that clicked the button. The button's
 * customId is generated server-side per proposal so it can only be triggered by someone who
 * has already seen the proposal embed.
 */
export async function handleAgentSupportPay(i: ButtonInteraction, manager: AgentManager): Promise<void> {
  const parts = i.customId.split(':');
  const proposalId = parts.slice(2).join(':');
  if (!proposalId) return void await i.reply({ content: 'Invalid button payload.', ephemeral: true });
  const guildId = i.guildId;
  if (!guildId) return void await i.reply({ content: 'This button only works inside a server.', ephemeral: true });
  // Ownership check: the proposal must belong to the same Discord user that clicked.
  const proposal = getAgentProposal(proposalId);
  if (!proposal) return void await i.reply({ content: 'Proposal not found.', ephemeral: true });
  if (proposal.userId !== i.user.id) {
    return void await i.reply({ content: 'This proposal belongs to another user.', ephemeral: true });
  }
  if (proposal.status !== 'pending_payment') {
    return void await i.reply({ content: `This proposal is \`${proposal.status}\`; nothing to pay.`, ephemeral: true });
  }
  await i.deferReply({ ephemeral: true });
  // AgentSupport only supports Economy payments. If we ever find a non-Economy
  // proposal here (legacy data), tell the user it's not payable through the bot.
  if (proposal.paymentMethod !== 'economy') {
    return void await i.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle('AgentSupport · Payment unavailable')
          .setColor(0xcc5555)
          .setDescription('This proposal uses a payment method that is no longer supported. Please contact an admin.'),
      ],
    });
  }
  const result = await manager.startEconomyCheckout(i.user.id, proposalId);
  const embed = buildEconomyPaymentReply(result);
  return void await i.editReply({ embeds: [embed] });
}

/**
 * Button handler for `agentsupport:cancel:<proposalId>`. Called when the user clicks the
 * "Cancel" button on the proposal embed. Cancels an unpaid proposal in-place; the user can
 * start a new one with /agentsupport start.
 */
export async function handleAgentSupportCancel(i: ButtonInteraction, manager: AgentManager): Promise<void> {
  const parts = i.customId.split(':');
  const proposalId = parts.slice(2).join(':');
  if (!proposalId) return void await i.reply({ content: 'Invalid button payload.', ephemeral: true });
  const proposal = getAgentProposal(proposalId);
  if (!proposal) return void await i.reply({ content: 'Proposal not found.', ephemeral: true });
  if (proposal.userId !== i.user.id) {
    return void await i.reply({ content: 'This proposal belongs to another user.', ephemeral: true });
  }
  if (proposal.status !== 'pending_payment') {
    return void await i.reply({ content: `This proposal is \`${proposal.status}\`; cannot be cancelled here.`, ephemeral: true });
  }
  const result = manager.cancelProposal(proposalId, i.user.id);
  if (!result.ok) return void await i.reply({ content: `Cancel failed: ${result.reason}`, ephemeral: true });
  // Disable the buttons on the original embed by editing it (no new components = buttons vanish).
  try {
    await i.update({
      embeds: [
        new EmbedBuilder()
          .setTitle('AgentSupport · Proposal cancelled')
          .setColor(0x999999)
          .setDescription(`Proposal \`${proposalId}\` was cancelled. You can start a new one with \`/agentsupport start\`.`),
      ],
      components: [],
    });
  } catch {
    // If the original message can't be edited (e.g. the user deleted it), fall back to a
    // follow-up reply so the user still sees confirmation.
    return void await i.reply({ content: `Proposal \`${proposalId}\` cancelled.`, ephemeral: true });
  }
}
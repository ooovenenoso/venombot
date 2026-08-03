import {
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type AutocompleteInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  MessageFlags,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';
import { errorEmbed, infoEmbed, successEmbed } from '../../discord/embed-helpers.js';
import { listServers } from '../../db/repositories/servers.js';
import { handleServerAutocomplete } from '../../discord/autocomplete-server.js';
import {
  upsertLinkedAccount,
  getLinkedAccount,
  listLinkedAccountsForUser,
  type LinkedPlatform,
} from './repository.js';
import { rce } from '../../rce/bridge.js';
import { sendDiscordWebhook } from '../../discord/webhook.js';
import { resolveRuntimeWebhookUrl } from '../../saas/webhook-secret-store.js';
import { getDatabase } from '../../db/connection.js';
import { isServerMuted } from '../../db/repositories/servers.js';

const MODAL_PREFIX_CREATE = 'link-ign-create';
const MODAL_PREFIX_EDIT = 'link-ign-edit';
const MODAL_PREFIX_UNLINK_BTN = 'link-unlink-confirm';

export const linkCommand = new SlashCommandBuilder()
  .setName('link')
  .setDescription('Link your Discord account to an in-game identity on a server')
  .addSubcommand((s) =>
    s
      .setName('create')
      .setDescription('Create a new link on a server')
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Server identifier')
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addStringOption((o) =>
        o
          .setName('platform')
          .setDescription('Console platform')
          .setRequired(true)
          .addChoices(
            { name: 'PlayStation', value: 'ps' },
            { name: 'Xbox', value: 'xbox' },
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('edit')
      .setDescription('Edit your existing link on a server (change your in-game name)')
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Server identifier')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('unlink')
      .setDescription('Unlink your Discord from an in-game identity on a server')
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Server identifier')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setDescription('Show your linked accounts on this guild')
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Server identifier (optional — omit to show all)')
          .setRequired(false)
          .setAutocomplete(true),
      ),
  );

// ───────── Custom-id helpers ─────────

export function modalCustomId(
  kind: 'create' | 'edit',
  guildId: string,
  serverId: string,
  platform: LinkedPlatform,
  userId: string,
): string {
  const prefix = kind === 'create' ? MODAL_PREFIX_CREATE : MODAL_PREFIX_EDIT;
  return `${prefix}:${guildId}:${serverId}:${platform}:${userId}`;
}

export function parseLinkModalCustomId(
  customId: string,
): {
  kind: 'create' | 'edit';
  guildId: string;
  serverId: string;
  platform: LinkedPlatform;
  userId: string;
} | null {
  const parts = customId.split(':');
  if (parts.length !== 5) return null;
  const [prefix, guildId, serverId, platform, userId] = parts;
  if (prefix !== MODAL_PREFIX_CREATE && prefix !== MODAL_PREFIX_EDIT) {
    return null;
  }
  if (platform !== 'ps' && platform !== 'xbox') return null;
  return {
    kind: prefix === MODAL_PREFIX_CREATE ? 'create' : 'edit',
    guildId,
    serverId,
    platform: platform as LinkedPlatform,
    userId,
  };
}

export function unlinkButtonCustomId(
  guildId: string,
  serverId: string,
  userId: string,
): string {
  return `${MODAL_PREFIX_UNLINK_BTN}:${guildId}:${serverId}:${userId}`;
}

export function parseUnlinkButtonCustomId(
  customId: string,
): { guildId: string; serverId: string; userId: string } | null {
  const parts = customId.split(':');
  if (parts.length !== 4 || parts[0] !== MODAL_PREFIX_UNLINK_BTN) return null;
  return { guildId: parts[1], serverId: parts[2], userId: parts[3] };
}

// ───────── Slash command entry ─────────

export async function handleLink(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  if (!interaction.guildId) {
    await interaction.reply({
      embeds: [errorEmbed('This command must be used in a guild.')],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const sub = interaction.options.getSubcommand();
  const guildId = interaction.guildId;
  const userId = interaction.user.id;
  const userTag = interaction.user.tag;

  if (sub === 'create') {
    const serverId = interaction.options.getString('server', true);
    const platform = interaction.options.getString('platform', true) as LinkedPlatform;

    const server = listServers(guildId).find((s) => s.id === serverId);
    if (!server) {
      await interaction.reply({
        embeds: [errorEmbed(`Server "${serverId}" is not registered.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Block duplicates so /link create doesn't silently overwrite.
    const existing = getLinkedAccount(guildId, serverId, userId);
    if (existing) {
      await interaction.reply({
        embeds: [
          errorEmbed(
            `You already have a link on \`${serverId}\`: **${existing.ingameName}** (${existing.platform.toUpperCase()}). Use \`/link edit\` to change your ingame name, or \`/link unlink\` to remove it first.`,
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId(modalCustomId('create', guildId, serverId, platform, userId))
      .setTitle(`Link on ${server.label}`);

    const ignInput = new TextInputBuilder()
      .setCustomId('ingame_name')
      .setLabel('In-game name')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMinLength(1)
      .setMaxLength(32)
      .setPlaceholder('Your Rust character name');

    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(ignInput),
    );

    await interaction.showModal(modal);
    return;
  }

  if (sub === 'edit') {
    const serverId = interaction.options.getString('server', true);
    const server = listServers(guildId).find((s) => s.id === serverId);
    if (!server) {
      await interaction.reply({
        embeds: [errorEmbed(`Server "${serverId}" is not registered.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const existing = getLinkedAccount(guildId, serverId, userId);
    if (!existing) {
      await interaction.reply({
        embeds: [
          errorEmbed(
            `You have no link on \`${serverId}\`. Use \`/link create\` to set one up first.`,
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId(
        modalCustomId('edit', guildId, serverId, existing.platform, userId),
      )
      .setTitle(`Edit link on ${server.label}`);

    const ignInput = new TextInputBuilder()
      .setCustomId('ingame_name')
      .setLabel('In-game name')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMinLength(1)
      .setMaxLength(32)
      .setValue(existing.ingameName)
      .setPlaceholder('Your Rust character name');

    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(ignInput),
    );

    await interaction.showModal(modal);
    return;
  }

  if (sub === 'unlink') {
    const serverId = interaction.options.getString('server', true);
    const server = listServers(guildId).find((s) => s.id === serverId);
    if (!server) {
      await interaction.reply({
        embeds: [errorEmbed(`Server "${serverId}" is not registered.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const existing = getLinkedAccount(guildId, serverId, userId);
    if (!existing) {
      await interaction.reply({
        embeds: [
          errorEmbed(`You have no linked account on \`${serverId}\`.`),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const confirm = new ButtonBuilder()
      .setCustomId(unlinkButtonCustomId(guildId, serverId, userId))
      .setLabel(`Unlink ${existing.ingameName}`)
      .setStyle(ButtonStyle.Danger)
      .setEmoji('⚠️');
    const cancel = new ButtonBuilder()
      .setCustomId(`link-unlink-cancel:${userId}`)
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Secondary);

    await interaction.reply({
      embeds: [
        infoEmbed(
          `You are about to unlink **${existing.ingameName}** (${existing.platform.toUpperCase()}) on \`${serverId}\`. This cannot be undone.`,
        ),
      ],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(confirm, cancel),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (sub === 'status') {
    const serverId = interaction.options.getString('server');
    if (serverId) {
      const existing = getLinkedAccount(guildId, serverId, userId);
      if (!existing) {
        await interaction.reply({
          embeds: [
            infoEmbed(
              `You have no linked account on \`${serverId}\`. Use \`/link create\` to set one up.`,
            ),
          ],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await interaction.reply({
        embeds: [
          successEmbed(
            `**Server:** \`${existing.serverId}\`\n**In-game name:** ${existing.ingameName}\n**Platform:** ${existing.platform.toUpperCase()}\n**Linked at:** ${existing.createdAt}`,
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const all = listLinkedAccountsForUser(guildId, userId);
    if (all.length === 0) {
      await interaction.reply({
        embeds: [
          infoEmbed(
            `You have no linked accounts on this guild. Use \`/link create\` to set one up.`,
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const lines = all.map(
      (a) =>
        `• \`${a.serverId}\` → **${a.ingameName}** (${a.platform.toUpperCase()}) — linked ${a.createdAt}`,
    );
    await interaction.reply({
      embeds: [
        successEmbed(
          `You have **${all.length}** linked account(s) on this guild:\n\n${lines.join('\n')}`,
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
}

export async function handleLinkAutocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  await handleServerAutocomplete(interaction as any);
}

// ───────── Sender announcement helper (reused by form handlers) ─────────

/**
 * Post the link/edit/unlink announcement to the sender channel of the
 * given server. Best-effort: silently swallowed errors. RCE path first,
 * webhook fallback when the server is disconnected.
 *
 * `kind` controls the English template:
 *   - create:  "{ign} has linked their Discord ({tag}) successfully."
 *   - edit:    "{oldIgn} has changed their linked account to {newIgn}."
 *   - unlink:  "{ign} has unlinked their Discord."
 */
export async function postLinkAnnouncement(
  guildId: string,
  serverId: string,
  kind: 'create' | 'edit' | 'unlink',
  args: { ingameName: string; newIngameName?: string; discordTag?: string },
): Promise<void> {
  if (isServerMuted(guildId, serverId)) {
    return;
  }

  const consoleWebhookUrl = resolveRuntimeWebhookUrl(guildId, 'console');
  if (!consoleWebhookUrl) return;

  const text =
    kind === 'create'
      ? `${args.ingameName} has linked their Discord (${args.discordTag ?? 'unknown'}) successfully.`
      : kind === 'edit'
        ? `${args.ingameName} has changed their linked account to ${args.newIngameName ?? '?'}.`
        : `${args.ingameName} has unlinked their Discord.`;

  const rceCommand = `say ${text.replace(/"/g, '\\"')}`;

  const identifier = `${guildId}:${serverId}`;
  const live = rce.getManager()?.getServers?.() ?? [];
  const isLive = (live as Array<{ identifier?: string }>).some(
    (s) => s.identifier === identifier,
  );

  if (isLive) {
    try {
      await rce.sendCommand(guildId, serverId, rceCommand);
      return;
    } catch {
      // fall through to webhook fallback
    }
  }

  try {
    await sendDiscordWebhook(consoleWebhookUrl, {
      content: `[${serverId}] ${rceCommand}`,
      username: `${serverId} say`,
    });
  } catch {
    // best-effort
  }
}

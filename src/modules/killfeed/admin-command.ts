/**
 * /killfeed-admin — admin-only command for managing the killfeed
 * module: enable / disable per server, view status, and adjust the
 * 4 pvp/pve flags.
 *
 * All subcommands require the `admin` authority (same as /admin).
 */
import {
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type AutocompleteInteraction,
  MessageFlags,
  EmbedBuilder,
} from 'discord.js';
import { errorEmbed, infoEmbed, successEmbed } from '../../discord/embed-helpers.js';
import { requireAuthz } from '../../discord/authz.js';
import { handleServerAutocomplete } from '../../discord/autocomplete-server.js';
import { listServers } from '../../db/repositories/servers.js';
import { ensureKillfeedLayout } from '../../discord/auto-config.js';
import {
  enableOptin,
  disableOptin,
  listOptins,
  patchOptin,
  getOptin,
} from './repository.js';
import { BRAND_FOOTER, BRAND_HEX, BRAND_VERSION, EmbedBrand } from '../../discord/branding.js';

function boolFromInput(v: string | null): boolean | undefined {
  if (v === null) return undefined;
  if (v === '1' || v === 'true' || v === 'on' || v === 'yes') return true;
  if (v === '0' || v === 'false' || v === 'off' || v === 'no') return false;
  return undefined;
}

export const killfeedAdminCommand = new SlashCommandBuilder()
  .setName('killfeed-admin')
  .setDescription('Manage the killfeed module (admin only)')
  .addSubcommand((s) =>
    s
      .setName('enable')
      .setDescription('Enable killfeed for a server (defaults: pvp=1, pve_*=0)')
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
      .setName('disable')
      .setDescription('Disable killfeed for a server (removes the optin row)')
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
      .setDescription('Show the killfeed config for this guild'),
  )
  .addSubcommand((s) =>
    s
      .setName('config')
      .setDescription('Adjust the 4 pvp/pve flags for a server')
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Server identifier')
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addStringOption((o) =>
        o
          .setName('pvp')
          .setDescription('Player killed by Player')
          .setRequired(false)
          .addChoices(
            { name: 'on', value: '1' },
            { name: 'off', value: '0' },
          ),
      )
      .addStringOption((o) =>
        o
          .setName('pve_npc')
          .setDescription('Player killed by NPC (bear, wolf, etc)')
          .setRequired(false)
          .addChoices(
            { name: 'on', value: '1' },
            { name: 'off', value: '0' },
          ),
      )
      .addStringOption((o) =>
        o
          .setName('pve_entity')
          .setDescription('Player killed by trap / vehicle / structure')
          .setRequired(false)
          .addChoices(
            { name: 'on', value: '1' },
            { name: 'off', value: '0' },
          ),
      )
      .addStringOption((o) =>
        o
          .setName('pve_natural')
          .setDescription('Player died of natural cause (thirst, fall, etc)')
          .setRequired(false)
          .addChoices(
            { name: 'on', value: '1' },
            { name: 'off', value: '0' },
          ),
      ),
  );

export async function handleKillfeedAdmin(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  if (!(await requireAuthz(interaction, 'admin'))) return;
  if (!interaction.guildId) return;
  const guildId = interaction.guildId;
  const sub = interaction.options.getSubcommand();

  if (sub === 'enable') {
    const serverId = interaction.options.getString('server', true);
    const known = listServers(guildId).some((s) => s.id === serverId);
    if (!known) {
      await interaction.reply({
        embeds: [errorEmbed(`Server "${serverId}" is not registered.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    // Patch-in the killfeed Discord layout if the guild bootstrapped
    // before the killfeed module shipped. Returns null if the guild has
    // no channels row at all (bot never ran /server add) — bail out with
    // a hint instead of upserting an orphan optin.
    const guild = interaction.guild;
    if (!guild) {
      await interaction.reply({
        embeds: [errorEmbed('Killfeed can only be enabled inside a guild.')],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const layout = await ensureKillfeedLayout(guild);
    if (!layout) {
      await interaction.reply({
        embeds: [
          infoEmbed(
            'The bridge has not bootstrapped this guild yet. Run `/server add` first to create the channels layout.',
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const optin = enableOptin(guildId, serverId);
    if (!optin) {
      await interaction.reply({
        embeds: [errorEmbed('Failed to enable killfeed for this server.')],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await interaction.reply({
      embeds: [
        successEmbed(
          `Killfeed enabled on \`${serverId}\`. Defaults: pvp=1, pve_npc=0, pve_entity=0, pve_natural=0. Use \`/killfeed-admin config\` to change them.`,
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (sub === 'disable') {
    const serverId = interaction.options.getString('server', true);
    const removed = disableOptin(guildId, serverId);
    if (!removed) {
      await interaction.reply({
        embeds: [infoEmbed(`Killfeed was not enabled on \`${serverId}\`.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await interaction.reply({
      embeds: [successEmbed(`Killfeed disabled on \`${serverId}\`.`)],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (sub === 'status') {
    const all = listOptins(guildId);
    if (all.length === 0) {
      await interaction.reply({
        embeds: [infoEmbed('No servers have killfeed enabled in this guild.')],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const lines = all.map(
      (o) =>
        `• \`${o.serverId}\` — ${o.enabled ? '✅' : '❌'} | pvp=${num(o.pvp)} pve_npc=${num(o.pveNpc)} pve_entity=${num(o.pveEntity)} pve_natural=${num(o.pveNatural)}`,
    );
    await interaction.reply({
      embeds: [
        successEcho('Killfeed status', lines.join('\n')),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (sub === 'config') {
    const serverId = interaction.options.getString('server', true);
    const current = getOptin(guildId, serverId);
    if (!current) {
      await interaction.reply({
        embeds: [
          errorEmbed(
            `\`${serverId}\` is not enabled. Run \`/killfeed-admin enable server:${serverId}\` first.`,
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const pvp = boolFromInput(interaction.options.getString('pvp'));
    const pveNpc = boolFromInput(interaction.options.getString('pve_npc'));
    const pveEntity = boolFromInput(interaction.options.getString('pve_entity'));
    const pveNatural = boolFromInput(interaction.options.getString('pve_natural'));
    const updated = patchOptin(guildId, serverId, {
      pvp,
      pveNpc,
      pveEntity,
      pveNatural,
    });
    if (!updated) {
      await interaction.reply({
        embeds: [errorEmbed(`Failed to update config for \`${serverId}\`.`)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await interaction.reply({
      embeds: [
        successEmbed(
          `Updated \`${serverId}\`: pvp=${num(updated.pvp)} pve_npc=${num(updated.pveNpc)} pve_entity=${num(updated.pveEntity)} pve_natural=${num(updated.pveNatural)}`,
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
}

function num(b: boolean): string {
  return b ? '1' : '0';
}

function successEcho(title: string, body: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(BRAND_HEX[EmbedBrand.Success])
    .setTitle(title)
    .setDescription(body.length > 4096 ? body.slice(0, 4093) + '…' : body)
    .setFooter({ text: `${BRAND_FOOTER} • ${BRAND_VERSION}` })
    .setTimestamp(new Date());
}

export async function handleKillfeedAdminAutocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  await handleServerAutocomplete(interaction as any);
}

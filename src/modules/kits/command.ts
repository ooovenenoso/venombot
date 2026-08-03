/**
 * /kit admin command — create / edit / remove / list.
 *
 * Subcommands
 *   create    → opens a modal with kit_name, cooldown, the
 *                trigger quickchat (free-text, validated against
 *                the catalog), optional notices, etc.
 *   edit      → modal pre-filled with current values.
 *   remove    → embed with rule details + confirm/cancel select.
 *   list      → embeds with every rule in the guild.
 *
 * Authz: `admin`.
 *
 * Why no autocomplete on the `server` option
 * ==========================================
 * Discord's StringSelectMenu-based autocomplete falls back to a
 * generic popup that does NOT pre-call our handler with the search
 * query for single-guild/bot deployments when the option's min/max
 * values get out of sync or the registry hot-reloads. To make `/kit
 * create` reliable for the current single-server deployment we drop
 * the autocomplete flag entirely — the admin types the server
 * identifier and we validate it against `listServers(guildId)` in
 * the handler. The check still fails fast on a typo.
 *
 * For multi-server deployments you can re-enable autocomplete
 * later by adding `setAutocomplete(true)` and providing search
 * results in `handleKitAutocomplete` (handler is already in
 * place).
 */
import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  EmbedBuilder,
  MessageFlags,
} from 'discord.js';
import type { Logger } from 'pino';
import { requireAuthz } from '../../discord/authz.js';
import {
  infoEmbed,
  successEmbed,
} from '../../discord/embed-helpers.js';
import { listServers } from '../../db/repositories/servers.js';
import { getLogger } from '../../logger.js';
import {
  SAY_PRESETS,
  SAY_PRESET_BY_ID,
  type SayPresetId,
} from './say-presets.js';

const log = getLogger().child({ module: 'kits-command' });
import {
  listKitRulesForGuild,
  listKitRulesForServer,
  getKitRuleById,
} from '../../db/repositories/kits.js';
import { isKnownQuickChatEnum } from './quickchat-catalog.js';
import { postAudit } from '../../discord/audit.js';

export const MIN_COOLDOWN_MIN = 1;
export const MAX_COOLDOWN_MIN = 43200; // 30 días
const KIT_NAME_MAX = 64;
export { KIT_NAME_MAX };
const SAY_MAX = 500;
export { SAY_MAX };

export const kitCommandData = new SlashCommandBuilder()
  .setName('kit')
  .setDescription('Manage kit delivery rules triggered by quickchats (v5)')
  .addSubcommand((s) =>
    s
      .setName('create')
      .setDescription('Create a new kit rule')
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Target server identifier')
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addStringOption((o) =>
        o
          .setName('quickchat_category')
          .setDescription('Quickchat category')
          .setRequired(true)
          .addChoices(
            { name: 'Need', value: 'Need' }, { name: 'Have', value: 'Have' },
            { name: 'Response', value: 'Response' }, { name: 'Combat', value: 'Combat' },
            { name: 'Building', value: 'Building' }, { name: 'Activity', value: 'Activity' },
            { name: 'Question', value: 'Question' }, { name: 'Order', value: 'Order' },
            { name: 'Location', value: 'Location' },
          ),
      )
      .addStringOption((o) =>
        o
          .setName('trigger_quickchat')
          .setDescription('Quickchat enum that triggers the kit (autocomplete)')
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addStringOption((o) =>
        o
          .setName('say_preset')
          .setDescription(
            'Optional: pre-fill the notice templates with a coloured preset',
          )
          .setRequired(false)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('edit')
      .setDescription('Edit an existing kit rule')
      .addStringOption((o) =>
        o
          .setName('rule')
          .setDescription('Pick the rule to edit')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setDescription('Remove a kit rule')
      .addStringOption((o) =>
        o
          .setName('rule')
          .setDescription('Pick the rule to remove')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('list')
      .setDescription('List rules in this guild')
      .addStringOption((o) =>
        o
          .setName('server')
          .setDescription('Optional: scope to one server')
          .setRequired(false)
          .setAutocomplete(true),
      ),
  )
  .setDefaultMemberPermissions(0)
  .toJSON();

export async function handleKitCommand(
  interaction: ChatInputCommandInteraction,
  log: Logger,
): Promise<void> {
  if (!(await requireAuthz(interaction, 'admin'))) return;

  const sub = interaction.options.getSubcommand();
  const guildId = interaction.guildId!;

  if (sub === 'create') {
    const serverId = interaction.options.getString('server', true);
    const triggerQuickchat = interaction.options.getString(
      'trigger_quickchat',
      true,
    );
    // The autocomplete handler only returns known enums, but defend
    // against direct API calls (and a stale custom-id paste).
    if (!isKnownQuickChatEnum(triggerQuickchat)) {
      await interaction.reply({
        embeds: [
          infoEmbed(
            `Unknown quickchat enum **${triggerQuickchat}**. Pick one from the dropdown — typing the name directly isn't supported here.`,
          ),
        ],
        ephemeral: true,
      });
      return;
    }
    const servers = listServers(guildId);
    log.info(
      {
        sub: 'create',
        guildId,
        typedServerId: serverId,
        typedTrigger: triggerQuickchat,
        knownServerIds: servers.map((s) => s.id),
      },
      'kit create received',
    );
    // Compare case-insensitively so a Discord prop weird like
    // "example server" still matches the lowercase id stored in DB.
    // We surface the *typed* value in the error, not the stored
    // one, so the operator sees exactly what they pasted.
    const serverRow = servers.find(
      (s) => s.id.toLowerCase() === serverId.toLowerCase(),
    );
    if (!serverRow) {
      const known = servers.map((s) => `\`${s.id}\``).join(', ') || '(none)';
      await interaction.reply({
        embeds: [
          infoEmbed(
            `No server **${serverId}** registered for this guild. ` +
              `Known IDs: ${known}`,
          ),
        ],
        ephemeral: true,
      });
      return;
    }
    // Canonicalize back to the stored id before carrying into the
    // modal payload — that way kits_rules + the right scope match
    // later lookups.
    const canonicalServerId = serverRow.id;
    const presetId = interaction.options.getString('say_preset');
    let presetTemplates = ['', ''];
    if (presetId) {
      const preset = SAY_PRESET_BY_ID[presetId as SayPresetId];
      if (!preset) {
        await interaction.reply({
          embeds: [
            infoEmbed(
              `Unknown say preset **${presetId}**. Pick one from the dropdown.`,
            ),
          ],
          ephemeral: true,
        });
        return;
      }
      presetTemplates = preset.sayTemplates.split('\n', 2) as [string, string];
      if (presetTemplates.length < 2) {
        presetTemplates = [presetTemplates[0] ?? '', ''];
      }
    }
    const modal = new ModalBuilder()
      // Embed already-selected values into the custom id so the form
      // handler doesn't need to ask for them again.
      .setCustomId(
        `kit-create:${guildId}:${interaction.user.id}:${canonicalServerId}:${triggerQuickchat}`,
      )
      .setTitle(
        `Kit rule on ${serverRow.label}  ·  ${triggerQuickchat}`,
      )
      .addComponents(
        kitNameInput(''),
        cooldownInput(60),
        requiresLinkInput(true),
        sayTemplatesInput(presetTemplates[0], presetTemplates[1]),
      );
    await interaction.showModal(modal);
    return;
  }

  if (sub === 'edit') {
    const idStr = interaction.options.getString('rule', true);
    const id = Number(idStr);
    const row = getKitRuleById(id);
    if (!row || row.guildId !== guildId) {
      await interaction.reply({
        embeds: [infoEmbed(`No kit rule **#${idStr}** in this guild.`)],
        ephemeral: true,
      });
      return;
    }
    const modal = new ModalBuilder()
      // Embed trigger_quickchat in the custom id so the modal stays
      // under the 5-ActionRow cap. The trigger is implicit for an
      // existing rule — operators who want to change which quickchat
      // fires the kit should create a new rule and remove this one.
      .setCustomId(
        `kit-edit:${guildId}:${interaction.user.id}:${row.id}:${row.triggerQuickchat}`,
      )
      .setTitle(`Edit kit rule on ${row.serverId}  ·  ${row.triggerQuickchat}`)
      .addComponents(
        kitNameInput(row.kitName),
        cooldownInput(row.cooldownMin),
        requiresLinkInput(row.requiresLink),
        sayTemplatesInput(row.onRedeemSay ?? '', row.onCooldownSay ?? ''),
      );
    await interaction.showModal(modal);
    return;
  }

  if (sub === 'remove') {
    const idStr = interaction.options.getString('rule', true);
    const id = Number(idStr);
    const row = getKitRuleById(id);
    if (!row || row.guildId !== guildId) {
      await interaction.reply({
        embeds: [infoEmbed(`No kit rule **#${idStr}** in this guild.`)],
        ephemeral: true,
      });
      return;
    }
    const embed = new EmbedBuilder()
      .setTitle('🗑️ Remove kit rule?')
      .addFields(
        { name: 'Server', value: row.serverId, inline: true },
        { name: 'Kit', value: row.kitName, inline: true },
        {
          name: 'Trigger',
          value: row.triggerQuickchat,
          inline: true,
        },
        {
          name: 'Cooldown',
          value: `${row.cooldownMin}m`,
          inline: true,
        },
      );
    const selectRow =
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(
            `kit-remove-confirm:${guildId}:${interaction.user.id}:${row.id}`,
          )
          .setPlaceholder('Confirm or cancel')
          .addOptions(
            { label: 'Remove', value: 'remove' },
            { label: 'Cancel', value: 'cancel' },
          ),
      );
    await interaction.reply({
      embeds: [embed],
      components: [selectRow],
      ephemeral: true,
    });
    return;
  }

  if (sub === 'list') {
    const maybeServer = interaction.options.getString('server');
    const rows = maybeServer
      ? listKitRulesForServer(guildId, maybeServer)
      : listKitRulesForGuild(guildId);
    if (rows.length === 0) {
      await interaction.reply({
        embeds: [
          infoEmbed('No kit rules yet. Use `/kit create` to add one.'),
        ],
        ephemeral: true,
      });
      return;
    }
    const embed = new EmbedBuilder()
      .setTitle(`🎁 Kit rules (${rows.length})`)
      .setColor(0x2ecc71);
    for (const r of rows) {
      embed.addFields({
        name: `#${r.id} · ${r.serverId} · ${r.kitName} · every ${r.cooldownMin}m · ${
          r.enabled ? '✅' : '⏸️'
        }`,
        value: `Trigger: \`${r.triggerQuickchat}\` · requires link: ${
          r.requiresLink ? 'yes' : 'no'
        }`,
        inline: false,
      });
    }
    await interaction.reply({
      embeds: [embed],
      ephemeral: true,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  log.warn({ sub }, 'unknown /kit subcommand');
}

// ─────────────── modal builders ───────────────
//
// Modals can only contain TextInputs (no StringSelectMenu), so
// the 80-element quickchat enum catalog lives in the slash command's
// `trigger_quickchat` autocomplete (Discord modals caps modals at 5
// ActionRows — one input per row). The chosen enum is then carried
// into the modal via the modal's custom id.
//
// \`kit givetoplayer\` docs (rce.js): 'starter', 'default', etc.
//
// ─────────────── modal builders ───────────────

function kitNameInput(defaultValue: string): ActionRowBuilder<TextInputBuilder> {
  return new ActionRowBuilder<TextInputBuilder>().addComponents(
    new TextInputBuilder()
      .setCustomId('kit_name')
      .setLabel('Kit name (passed to `kit givetoplayer`)')
      .setValue(defaultValue.slice(0, KIT_NAME_MAX))
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(KIT_NAME_MAX),
  );
}

function cooldownInput(defaultMin: number): ActionRowBuilder<TextInputBuilder> {
  return new ActionRowBuilder<TextInputBuilder>().addComponents(
    new TextInputBuilder()
      .setCustomId('cooldown_min')
      .setLabel(`Cooldown (minutes, ${MIN_COOLDOWN_MIN}-${MAX_COOLDOWN_MIN})`)
      .setValue(String(defaultMin))
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMinLength(1)
      .setMaxLength(6),
  );
}

function requiresLinkInput(
  defaultValue: boolean,
): ActionRowBuilder<TextInputBuilder> {
  return new ActionRowBuilder<TextInputBuilder>().addComponents(
    new TextInputBuilder()
      .setCustomId('requires_link')
      .setLabel('Require linked account? (yes / no)')
      .setValue(defaultValue ? 'yes' : 'no')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMinLength(2)
      .setMaxLength(3),
  );
}

function sayTemplatesInput(
  redeem: string,
  cooldown: string,
): ActionRowBuilder<TextInputBuilder> {
  // Discord modals cap at 5 ActionRows. To make room we fold the
  // two `say` templates into a single Paragraph input using a
  // 2-line convention the form handler parses:
  //
  //   line 1 → on_redeem_say  (when a kit is delivered)
  //   line 2 → on_cooldown_say (when the cooldown blocks a redeem)
  //
  // The line is blankable, so leaving the second line empty (or
  // omitting it entirely) means "no on_cooldown_say configured".
  // Operators can paste any prior block back via this same format.
  const combined = redeem + '\n' + cooldown;
  return new ActionRowBuilder<TextInputBuilder>().addComponents(
    new TextInputBuilder()
      .setCustomId('say_templates')
      // 33 chars (≤45).
      .setLabel('Say templates (line1 redeem, line2 cooldown)')
      .setValue(combined.slice(0, SAY_MAX * 2))
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false)
      .setMaxLength(SAY_MAX * 2),
  );
}

// Notice channel is no longer exposed in the modal — Discord caps
// modals at 5 ActionRows. We default to 'LOCAL' at insert time (see
// buildKitDefaultInput in form.ts) and the field stays editable via
// the repository patchKitRule API for operators who care.

// ─────────────────────────── exports for tests

export function parseKitModalCustomId(customId: string): {
  kind: 'create' | 'edit';
  guildId: string;
  userId: string;
  payload: string;
} | null {
  const parts = customId.split(':');
  if (parts.length < 4) return null;
  const kind = parts[0];
  if (kind !== 'kit-create' && kind !== 'kit-edit') return null;
  return {
    kind: kind === 'kit-create' ? 'create' : 'edit',
    guildId: parts[1],
    userId: parts[2],
    payload: parts.slice(3).join(':'),
  };
}

export { isKnownQuickChatEnum };

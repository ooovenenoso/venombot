import {
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
} from 'discord.js';
import {
  serverIdSchema,
  hostSchema,
  portSchema,
  labelSchema,
  passwordSchema,
} from '../../util/validation.js';
import { errorEmbed, successEmbed, warningEmbed } from '../embed-helpers.js';
import {
  upsertServerWithVenomSlot, upsertEncryptedServerWithVenomSlot, getServer,
  serverHasEncryptedRconPassword, VenomSlotUnavailableError,
} from '../../db/repositories/servers.js';
import { loadPrivateKeyFile, VenomSecretBox } from '../../saas/crypto.js';
import { rce } from '../../rce/bridge.js';
import { watcher } from '../../rce/reconnect.js';
import { postAudit } from '../audit.js';
import { requireAuthz } from '../authz.js';
import { loadEnv } from '../../env.js';
import { getLogger } from '../../logger.js';
import { authorizeVenomAccess } from '../../saas/membership.js';
import { getVenomSubscription } from '../../db/repositories/venom-saas.js';

export const SERVER_ADD_PREFIX = 'server-add';
export const SERVER_ADD_CUSTOM_ID = (guildId: string) =>
  `${SERVER_ADD_PREFIX}:${guildId}`;

export function buildServerAddModal(guildId: string): ModalBuilder {
  const id = new TextInputBuilder()
    .setCustomId('id')
    .setLabel('Server ID (lowercase, e.g. prod)')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(32);
  const label = new TextInputBuilder()
    .setCustomId('label')
    .setLabel('Label (shown in Discord)')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(64);
  const host = new TextInputBuilder()
    .setCustomId('host')
    .setLabel('Host (IP or domain)')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(255);
  const port = new TextInputBuilder()
    .setCustomId('port')
    .setLabel('RCON port')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(5);
  const password = new TextInputBuilder()
    .setCustomId('password')
    .setLabel('RCON password')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(256);

  return new ModalBuilder()
    .setCustomId(SERVER_ADD_CUSTOM_ID(guildId))
    .setTitle('Add Rust CE server')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(id),
      new ActionRowBuilder<TextInputBuilder>().addComponents(label),
      new ActionRowBuilder<TextInputBuilder>().addComponents(host),
      new ActionRowBuilder<TextInputBuilder>().addComponents(port),
      new ActionRowBuilder<TextInputBuilder>().addComponents(password),
    );
}

export function parseServerAddFields(values: Record<string, string>) {
  return {
    id: serverIdSchema.parse(values.id),
    label: labelSchema.parse(values.label),
    host: hostSchema.parse(values.host),
    port: portSchema.parse(values.port),
    password: passwordSchema.parse(values.password),
  };
}

export async function handleServerAddSubmit(interaction: any): Promise<void> {
  const [, guildId] = interaction.customId.split(':');
  if (!guildId || interaction.guildId !== guildId) {
    await interaction.reply({
      embeds: [errorEmbed('This server setup form does not belong to this Discord guild.')],
      ephemeral: true,
    });
    return;
  }
  if (!(await requireAuthz(interaction, 'owner'))) return;

  const fields = {
    id: interaction.fields.getTextInputValue('id'),
    label: interaction.fields.getTextInputValue('label'),
    host: interaction.fields.getTextInputValue('host'),
    port: interaction.fields.getTextInputValue('port'),
    password: interaction.fields.getTextInputValue('password'),
  };

  let parsed: ReturnType<typeof parseServerAddFields>;
  try {
    parsed = parseServerAddFields(fields);
  } catch (e: any) {
    await interaction.reply({
      embeds: [errorEmbed(`Invalid input: ${e.message ?? e}`)],
      ephemeral: true,
    });
    return;
  }

  const alreadyExisted = !!getServer(guildId, parsed.id);
  const membership = getVenomSubscription(guildId);
  if (!alreadyExisted && membership?.membershipStatus !== 'internal') {
    await interaction.reply({
      embeds: [errorEmbed('New customer gameservers must be verified through `/venom setup` before Checkout and provisioning.')],
      ephemeral: true,
    });
    return;
  }
  const gate = authorizeVenomAccess(
    {
      guildId,
      serverId: alreadyExisted ? parsed.id : null,
      action: alreadyExisted ? 'operate' : 'provision',
    },
    loadEnv().VENOM_ENTITLEMENT_MODE,
  );
  if (gate.wouldDeny) {
    getLogger().warn(
      {
        guildId,
        serverId: parsed.id,
        actorId: interaction.user.id,
        existing: alreadyExisted,
        reason: gate.reason,
        mode: gate.mode,
      },
      'VenomBot membership gate would deny server persistence',
    );
  }
  if (!gate.allowed) {
    await interaction.reply({
      embeds: [errorEmbed(
        alreadyExisted
          ? 'This gameserver does not have an active VenomBot slot.'
          : 'No paid gameserver slot is available. Use `/venom billing` to add a slot.',
      )],
      ephemeral: true,
    });
    return;
  }

  // Defer BEFORE the I/O. Modal submissions need a reply within 3s.
  // upsertServer + rce.connect can take longer than that.
  await interaction.deferReply({ ephemeral: true });

  try {
    if (alreadyExisted && serverHasEncryptedRconPassword(guildId, parsed.id)) {
      const box = new VenomSecretBox(loadPrivateKeyFile(loadEnv().VENOM_RCON_MASTER_KEY_FILE, 'VenomBot RCON master key'));
      upsertEncryptedServerWithVenomSlot(guildId, parsed, gate.mode === 'enforce', box);
    } else {
      upsertServerWithVenomSlot(guildId, parsed, gate.mode === 'enforce');
    }
  } catch (error) {
    if (error instanceof VenomSlotUnavailableError) {
      await interaction.editReply({ embeds: [errorEmbed('That paid gameserver slot was consumed by another request. Use `/venom billing` to add a slot.')] });
      return;
    }
    throw error;
  }

  // Invalidate the cached password only after persistence and slot consumption
  // commit together; a rolled-back race must not disturb the existing server.
  watcher.forgetServer(guildId, parsed.id);

  let connectError: string | null = null;
  try {
    await rce.connect(guildId, parsed.id, {
      host: parsed.host,
      port: parsed.port,
      password: parsed.password,
    });
  } catch (e: any) {
    connectError = e?.message ?? String(e);
  }

  await postAudit({
    guildId,
    actorId: interaction.user.id,
    actorTag: interaction.user.tag,
    action: alreadyExisted ? 'server.update' : 'server.add',
    target: parsed.id,
    details: `${parsed.host}:${parsed.port}`,
  });

  if (alreadyExisted) {
    await interaction.editReply({
      embeds: [
        connectError
          ? warningEmbed(
              `Server **${parsed.id}** updated, but RCE connect failed: ${connectError}`,
            )
          : successEmbed(
              `Server **${parsed.id}** updated and reconnected to RCON.`,
            ),
      ],
    });
  } else if (connectError) {
    await interaction.editReply({
      embeds: [
        warningEmbed(
          `Server **${parsed.id}** saved to DB but RCE connect failed: ${connectError}`,
        ),
      ],
    });
  } else {
    await interaction.editReply({
      embeds: [
        successEmbed(
          `Server **${parsed.label}** added and connected to RCE.`,
        ),
      ],
    });
  }
}
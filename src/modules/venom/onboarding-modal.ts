import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, type ModalSubmitInteraction } from 'discord.js';
import { buildServerAddModal, parseServerAddFields } from '../../discord/modals/server-add-modal.js';
import { errorEmbed } from '../../discord/embed-helpers.js';
import { requireVenomSetupAuthority } from '../../discord/authz.js';
import type { VenomOnboardingService } from '../../saas/onboarding.js';
import { ensureVenomControlCenter } from './control-center.js';

export const VENOM_ONBOARDING_MODAL_PREFIX = 'venom-onboarding-server';

export function buildVenomOnboardingServerModal(guildId: string, sessionId: string) {
  return buildServerAddModal(guildId)
    .setCustomId(`${VENOM_ONBOARDING_MODAL_PREFIX}:${guildId}:${sessionId}`)
    .setTitle('Verify your Rust server');
}

export async function handleVenomOnboardingServerModal(
  interaction: ModalSubmitInteraction,
  onboarding: VenomOnboardingService | null,
): Promise<void> {
  const [, guildId, sessionId] = interaction.customId.split(':');
  if (!guildId || !sessionId || interaction.guildId !== guildId) {
    await interaction.reply({ embeds: [errorEmbed('This onboarding form does not belong to this Discord guild.')], ephemeral: true });
    return;
  }
  if (!(await requireVenomSetupAuthority(interaction))) return;
  if (!onboarding) {
    await interaction.reply({ embeds: [errorEmbed('Secure VenomBot onboarding is temporarily unavailable.')], ephemeral: true });
    return;
  }
  let draft;
  try {
    draft = parseServerAddFields({
      id: interaction.fields.getTextInputValue('id'),
      label: interaction.fields.getTextInputValue('label'),
      host: interaction.fields.getTextInputValue('host'),
      port: interaction.fields.getTextInputValue('port'),
      password: interaction.fields.getTextInputValue('password'),
    });
  } catch (error) {
    await interaction.reply({ embeds: [errorEmbed(`Invalid server details: ${error instanceof Error ? error.message : String(error)}`)], ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    const verified = await onboarding.verifyServerDraft({
      sessionId, guildId, discordUserId: interaction.user.id, draft,
    });
    const continuation = await onboarding.continueAfterVerification({ sessionId, guildId, discordUserId: interaction.user.id });
    const identity = verified.serverIdentity ?? {};
    const identitySummary = Object.entries(identity).slice(0, 6)
      .map(([key, value]) => `**${key}:** ${String(value).slice(0, 120)}`).join('\n') || 'RCON serverinfo returned a valid response.';
    if (continuation.mode === 'checkout') {
      await interaction.editReply({
        embeds: [new EmbedBuilder()
          .setColor(0x22c55e)
          .setTitle('RCON verified — continue to Stripe')
          .setDescription([
            `Endpoint **${verified.verifiedHost}:${verified.verifiedPort}** was verified and reserved for this guild.`,
            '', identitySummary, '',
            `Checkout requests **${verified.requestedQuantity}** gameserver slot${verified.requestedQuantity === 1 ? '' : 's'}.`,
            'VenomBot will provision and reconnect the server only after signed Stripe authority confirms access.',
          ].join('\n'))
          .setFooter({ text: 'Temporary RCON credentials are encrypted and expire with this onboarding session.' })],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(continuation.reused ? 'Resume secure checkout' : 'Continue to secure checkout').setURL(continuation.url),
        )],
      });
    } else if (continuation.mode === 'provisioned') {
      await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x22c55e).setTitle('Gameserver activated')
        .setDescription(`**${draft.label}** was verified, encrypted, assigned to an available slot and connected to RCE.\n\n${identitySummary}`)] });
    } else {
      await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x635bff).setTitle('Slot upgrade submitted')
        .setDescription('Stripe is processing the prorated slot increase. The verified server remains encrypted and reserved, and will activate only after the paid quantity is authoritative. Use `/venom portal` if Stripe requires payment action.')] });
    }
    if (continuation.mode === 'provisioned' && interaction.guild) {
      await ensureVenomControlCenter(interaction.guild).catch(() => undefined);
    }
  } catch (error) {
    await interaction.editReply({
      embeds: [errorEmbed(error instanceof Error ? error.message.slice(0, 1000) : 'Secure onboarding failed.')],
    });
  }
}

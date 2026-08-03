import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { requireAuthz } from '../discord/authz.js';
import { getServer } from '../db/repositories/servers.js';
import { buildSendModal } from '../discord/modals/send-modal.js';
import { errorEmbed } from '../discord/embed-helpers.js';

export const sendCommand = new SlashCommandBuilder()
  .setName('send')
  .setDescription('Open a modal to send an RCON command to a server')
  .addStringOption((o) =>
    o
      .setName('server')
      .setDescription('Server ID')
      .setRequired(true)
      .setAutocomplete(true),
  )
  .setDefaultMemberPermissions(0);

export async function handleSend(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const guildId = interaction.guildId!;
  if (!(await requireAuthz(interaction, 'admin'))) return;
  const id = interaction.options.getString('server', true);
  if (!getServer(guildId, id)) {
    await interaction.reply({
      embeds: [errorEmbed(`Server "${id}" not found.`)],
      ephemeral: true,
    });
    return;
  }
  await interaction.showModal(buildSendModal(guildId, id));
}
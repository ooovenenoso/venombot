/**
 * /control — runtime operations against a single registered server.
 *
 * Distinct from /server which is configuration-only (add, remove, list, reconnect).
 * Subcommands map 1:1 to the destructive-button flow used in #console-receiver,
 * with the same authorization levels and the same confirm-modal gate for
 * restart/shutdown/quit.
 */
import {
  ChatInputCommandInteraction,
  MessageFlags,
  SlashCommandBuilder,
  SlashCommandSubcommandsOnlyBuilder,
} from "discord.js";
import { getServer } from "../db/repositories/servers.js";
import { requireAuthz } from "../discord/authz.js";
import { runServerAction } from "../discord/server-control.js";
import { requestConfirmation } from "../discord/confirm-flow.js";
import { getLogger } from "../logger.js";

const log = getLogger().child({ module: "control-cmd" });

export const controlCommand = new SlashCommandBuilder()
  .setName("control")
  .setDescription("Runtime operations against a registered server (info, players, save, restart, shutdown, quit)")
  .setDefaultMemberPermissions(0)
  .addSubcommand((s) =>
    s
      .setName("info")
      .setDescription("Show server info (hostname, map, players, fps, uptime)")
      .addStringOption((o) =>
        o.setName("server").setDescription("Server id").setRequired(true).setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName("players")
      .setDescription("List online players")
      .addStringOption((o) =>
        o.setName("server").setDescription("Server id").setRequired(true).setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName("save")
      .setDescription("Save the world (no confirm)")
      .addStringOption((o) =>
        o.setName("server").setDescription("Server id").setRequired(true).setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName("restart")
      .setDescription("Restart the server (requires typing RESTART <seconds>)")
      .addStringOption((o) =>
        o.setName("server").setDescription("Server id").setRequired(true).setAutocomplete(true),
      )
      .addIntegerOption((o) =>
        o
          .setName("seconds")
          .setDescription("Graceful shutdown delay in seconds (default 60)")
          .setMinValue(5)
          .setMaxValue(3600),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName("shutdown")
      .setDescription("Shut the server down (requires typing SHUTDOWN <seconds>)")
      .addStringOption((o) =>
        o.setName("server").setDescription("Server id").setRequired(true).setAutocomplete(true),
      )
      .addIntegerOption((o) =>
        o
          .setName("seconds")
          .setDescription("Graceful shutdown delay in seconds (default 60)")
          .setMinValue(5)
          .setMaxValue(3600),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName("quit")
      .setDescription("Hard-quit the server (requires typing QUIT — owner only)")
      .addStringOption((o) =>
        o.setName("server").setDescription("Server id").setRequired(true).setAutocomplete(true),
      ),
  ) as SlashCommandSubcommandsOnlyBuilder;

async function replyEphemeral(
  interaction: ChatInputCommandInteraction,
  body: string,
): Promise<void> {
  const content = body.length > 1900 ? body.slice(0, 1900) + "\n…(truncated)" : body;
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ content });
  } else {
    await interaction.reply({ content, flags: MessageFlags.Ephemeral });
  }
}

export async function handleControlCommand(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  if (!interaction.guildId || !interaction.member) {
    await replyEphemeral(interaction, "Este comando solo funciona dentro de un servidor de Discord.");
    return;
  }

  const sub = interaction.options.getSubcommand();
  const serverId = interaction.options.getString("server", true);
  const seconds = interaction.options.getInteger("seconds") ?? 60;

  // Resolve server early so we can give a clear error if the id is wrong.
  const cfg = getServer(interaction.guildId!, serverId);
  if (!cfg) {
    await replyEphemeral(
      interaction,
      `No hay un servidor registrado con id \`${serverId}\` en este guild.`,
    );
    return;
  }

  // Authz per action. Quit is owner-only; everything else operator+.
  const requiredLevel = sub === "quit" ? "owner" : "operator";
  if (!(await requireAuthz(interaction, requiredLevel))) return;

  // Defer so we can survive RCE round-trip > 3s without "Unknown interaction 10062".
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (sub === "restart" || sub === "shutdown" || sub === "quit") {
    // Hand off to confirm flow; the modal reply will eventually call runServerAction
    // via the registered callback. We do not execute here.
    await requestConfirmation({
      interaction,
      action: sub,
      guildId: interaction.guildId,
      serverId,
      seconds,
      execute: async (modalSubmit) => {
        const result = await runServerAction(
          {
            guildId: interaction.guildId!,
            serverId,
            action: sub,
            args: { seconds },
          },
          log,
        );
        await modalSubmit.reply({
          content: result.ok
            ? `✅ \`${sub.toUpperCase()} ${seconds}\` sent to \`${serverId}\`.\n\n${result.message}`
            : `⚠️ \`${sub.toUpperCase()} ${seconds}\` failed for \`${serverId}\`.\n\n${result.message}`,
          ephemeral: true,
        });
      },
    });
    return;
  }

  // Non-destructive: info, players, save — run directly.
  const actionName = sub === "info" ? "serverinfo" : sub;
  const result = await runServerAction(
    {
      guildId: interaction.guildId,
      serverId,
      action: actionName as "restart" | "shutdown" | "save" | "quit" | "serverinfo" | "players",
      args: undefined,
    },
    log,
  );
  await replyEphemeral(interaction, result.message);
}

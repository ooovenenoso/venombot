import type { ChatInputCommandInteraction } from 'discord.js';
import { serverCommand, handleServerCommand } from '../commands/server.js';
import { controlCommand, handleControlCommand } from '../commands/control.js';
import { sendCommand, handleSend } from '../commands/send.js';
import { adminCommand, handleAdmin } from '../commands/admin.js';

type Handler = (i: ChatInputCommandInteraction) => Promise<void> | void;
const handlers = new Map<string, Handler>();
const data: unknown[] = [];

handlers.set('server', handleServerCommand);
data.push(serverCommand.toJSON());
handlers.set('control', handleControlCommand);
data.push(controlCommand.toJSON());
handlers.set('send', handleSend);
data.push(sendCommand.toJSON());
handlers.set('admin', handleAdmin);
data.push(adminCommand.toJSON());

/**
 * Register an additional slash command (used by modules).
 * Must be called before `registerSlashCommands()` deploys to Discord.
 */
export function addCommand(
  name: string,
  json: unknown,
  handler: Handler,
): void {
  if (handlers.has(name)) {
    throw new Error(`slash command "${name}" already registered`);
  }
  handlers.set(name, handler);
  data.push(json);
}

export const slashCommandData = data;

export async function dispatchSlashCommand(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const h = handlers.get(interaction.commandName);
  if (!h) {
    await interaction.reply({ content: 'Unknown command.', ephemeral: true });
    return;
  }
  await Promise.resolve(h(interaction));
}

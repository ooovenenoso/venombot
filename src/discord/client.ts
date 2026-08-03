import { Client, GatewayIntentBits, Events } from 'discord.js';
import { loadEnv } from '../env.js';
import { getLogger } from '../logger.js';
import { onGuildCreate } from '../handlers/guild-create.js';

let client: Client | null = null;

export function getClient(): Client {
  if (client) return client;
  const log = getLogger();
  client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMembers,
    ],
  });
  client.once(Events.ClientReady, async (c) => {
    log.info({ botTag: c.user.tag, guilds: c.guilds.cache.size }, 'discord ready');
    for (const [, g] of c.guilds.cache) {
      await onGuildCreate(g);
    }
  });
  client.on(Events.GuildCreate, onGuildCreate);
  return client;
}

export async function startBot(): Promise<void> {
  const env = loadEnv();
  const log = getLogger();
  const c = getClient();
  await c.login(env.DISCORD_TOKEN);
  log.info('discord login complete');
}

export function __resetClientForTests(): void {
  client = null;
}
import { loadEnv } from '../src/env.js';
import { REST, Routes } from 'discord.js';

async function main() {
  const env = loadEnv();
  if (!env.DISCORD_CLIENT_ID) {
    console.error('DISCORD_CLIENT_ID is required to clear commands.');
    process.exit(1);
  }
  const rest = new REST({ version: '10' }).setToken(env.DISCORD_TOKEN);
  await rest.put(Routes.applicationCommands(env.DISCORD_CLIENT_ID), { body: [] });
  console.log('✓ global commands cleared');
}

main().catch((e) => {
  console.error('clear-commands FAILED:', e);
  process.exit(1);
});
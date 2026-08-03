import { handleServerAutocomplete } from '../src/discord/autocomplete-server.ts';
import { initDatabase, getDatabase, closeDatabase } from '../src/db/connection.ts';

initDatabase('data/rustbridge.sqlite');
const db = getDatabase();
const rows = db.prepare('SELECT id, guild_id, host, port, label FROM servers').all();
console.log('DB has', rows.length, 'servers:', rows);

const respondCalls = [];
const fakeInteraction = {
  guildId: '123456789012345678',
  options: { getFocused: () => '' },
  respond: async (p) => respondCalls.push(p),
};

await handleServerAutocomplete(fakeInteraction);
console.log('autocomplete responded:', JSON.stringify(respondCalls, null, 2));
closeDatabase();

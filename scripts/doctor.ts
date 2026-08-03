import { loadEnv } from '../src/env.js';
import {
  initDatabase,
  getDatabase,
} from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { listServers } from '../src/db/repositories/servers.js';

async function main() {
  const env = loadEnv();
  console.log('✓ env schema valid');
  console.log(`  HOME_GUILD_ID = ${env.HOME_GUILD_ID}`);

  initDatabase(env.DB_PATH);
  runMigrations(getDatabase());
  console.log(`✓ migrations applied to ${env.DB_PATH}`);

  const counts = getDatabase()
    .prepare(
      `
      SELECT 'tenants' AS t, COUNT(*) AS c FROM tenants
      UNION ALL SELECT 'servers', COUNT(*) FROM servers
      UNION ALL SELECT 'roles',   COUNT(*) FROM roles
      UNION ALL SELECT 'channels',COUNT(*) FROM channels
    `,
    )
    .all() as any[];
  for (const row of counts) {
    console.log(`  ${row.t}: ${row.c} rows`);
  }

  const guilds = (
    getDatabase().prepare('SELECT DISTINCT guild_id FROM tenants').all() as any[]
  ).map((r) => r.guild_id);
  for (const guildId of guilds) {
    const servers = listServers(guildId);
    console.log(`Guild ${guildId}: ${servers.length} server(s)`);
  }
  console.log('✓ doctor complete');
}

main().catch((e) => {
  console.error('doctor FAILED:', e);
  process.exit(1);
});
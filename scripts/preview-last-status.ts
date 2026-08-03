// Smoke test for /admin status formatting with last_status_json populated.
// Run with: npx tsx scripts/preview-last-status.ts
import 'dotenv/config';
import { loadEnv } from '../src/env.js';
import { initDatabase, getDatabase } from '../src/db/connection.js';
import { getServerLastStatus } from '../src/db/repositories/servers.js';

const env = loadEnv();
initDatabase(env.DB_PATH);
const db = getDatabase();
const guildId = env.HOME_GUILD_ID;
const servers = db
  .prepare('SELECT id, label, host, port FROM servers WHERE guild_id=?')
  .all(guildId) as Array<{ id: string; label: string; host: string; port: number }>;

const now = Date.now();
const fmtAge = (ms: number): string => {
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s ago`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`;
  return `${Math.floor(ms / 86_400_000)}d ago`;
};

for (const s of servers) {
  const last = getServerLastStatus(guildId, s.id);
  const info = last.info as
    | { Players?: number; MaxPlayers?: number; Map?: string; Framerate?: number }
    | null;
  console.log(`• \`${s.id}\` (${s.label}) — ${s.host}:${s.port}`);
  if (last.at) {
    const age = fmtAge(now - last.at);
    if (info && (info.Players != null || info.MaxPlayers != null || info.Map != null)) {
      const players = `${info.Players ?? '?'}/${info.MaxPlayers ?? '?'}`;
      const map = info.Map ? ` · ${info.Map}` : '';
      const fps = info.Framerate != null ? ` · ${Math.round(info.Framerate * 10) / 10} fps` : '';
      console.log(`  ↳ last seen: ${players} players${map}${fps} (${age})`);
    } else {
      console.log(`  ↳ last seen: snapshot from ${age}`);
    }
  } else {
    console.log(`  ↳ (no last_status yet)`);
  }
}
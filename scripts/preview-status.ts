/**
 * Smoke test: simulate a /admin status call by invoking the same code
 * path the handler uses, and print the resulting embed body. This is
 * a developer tool, not a unit test.
 */
import { initDatabase, closeDatabase, getDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { listRoles } from '../src/db/repositories/roles.js';
import { listServers, isServerMuted } from '../src/db/repositories/servers.js';
import { watcher } from '../src/rce/reconnect.js';
import { rce } from '../src/rce/bridge.js';

await rce.init();
const guildId = '123456789012345678';
initDatabase('data/rustbridge.sqlite');
runMigrations(getDatabase());

const now = Date.now();
const roles = listRoles(guildId);
const servers = listServers(guildId);

const liveIds = new Set<string>();
try {
  const live: any[] = rce.getManager()?.getServers?.() ?? [];
  for (const s of live) if (s.identifier) liveIds.add(s.identifier);
} catch {}

const lastActionByServer = new Map<string, { action: string; ts: string; actor: string }>();
try {
  const rows = getDatabase()
    .prepare(
      `SELECT a.target, a.action, a.ts, a.actor_tag
         FROM audit_log a
         INNER JOIN (
           SELECT target, MAX(ts) AS max_ts FROM audit_log
           WHERE guild_id = ? AND target IS NOT NULL GROUP BY target
         ) m ON m.target = a.target AND m.max_ts = a.ts
        WHERE a.guild_id = ?`,
    )
    .all(guildId, guildId) as Array<{ target: string; action: string; ts: string; actor_tag: string }>;
  for (const r of rows) {
    lastActionByServer.set(r.target, { action: r.action, ts: r.ts, actor: r.actor_tag });
  }
} catch {}

const fmtAge = (ms: number): string => {
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s ago`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`;
  return `${Math.floor(ms / 86_400_000)}d ago`;
};

const lines: string[] = [];
lines.push(`**Roles configured:** ${roles.length === 0 ? '_none_' : roles.map((r) => `${r.kind}:<@&${r.roleId}>`).join(', ')}`);
lines.push('');
lines.push(`**Servers (${servers.length}):**`);
for (const s of servers) {
  const identifier = `${guildId}:${s.id}`;
  const isLive = liveIds.has(identifier);
  const muted = isServerMuted(guildId, s.id);
  const snap = watcher.getServerSnapshot(guildId, s.id, now);
  const lastEv = lastActionByServer.get(s.id);
  const state = isLive ? '🟢 connected' : '🔴 disconnected';
  const mutedTag = muted ? ' 🔇' : '';
  const backoffTag = snap && snap.isInBackoff && snap.attempts > 0 ? ` · backoff ${fmtAge(snap.nextEligibleAt - now)}` : '';
  const attemptsTag = snap && snap.attempts > 0 ? ` · ${snap.attempts} attempt(s)` : '';
  const lastConnTag = snap?.lastConnectedAt ? ` · last up: ${fmtAge(now - snap.lastConnectedAt)}` : '';
  const lastErrTag = snap?.lastError ? `\n   ↳ last error: \`${snap.lastError.slice(0, 120)}\`` : '';
  const lastEvTag = lastEv ? `\n   ↳ last action: \`${lastEv.action}\` by ${lastEv.actor} (${fmtAge(now - new Date(lastEv.ts + 'Z').getTime())})` : '';
  lines.push(`• \`${s.id}\` (${s.label}) — ${s.host}:${s.port}${mutedTag}`);
  lines.push(`  ${state}${backoffTag}${attemptsTag}${lastConnTag}${lastErrTag}${lastEvTag}`);
}
lines.push('');
lines.push(`**Watcher:** sweeping every ${process.env.RCE_RECONNECT_INTERVAL_MS ?? '5000'}ms`);
lines.push(`**Bot uptime:** ${(process.uptime() / 3600).toFixed(1)}h`);

console.log('=== /admin status body ===');
console.log(lines.join('\n'));
closeDatabase();
process.exit(0);

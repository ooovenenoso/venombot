import { readFileSync } from 'fs';
const env = Object.fromEntries(
  readFileSync('.env', 'utf8').split('\n')
    .filter(l => l.includes('='))
    .map(l => l.split('=', 2))
);
const tk = env.DISCORD_TOKEN;
const cid = env.DISCORD_CLIENT_ID;
const gid = env.HOME_GUILD_ID;
const url = `https://discord.com/api/v10/applications/${cid}/guilds/${gid}/commands`;
fetch(url, { headers: { Authorization: 'Bot ' + tk } })
  .then(r => r.json())
  .then(d => {
    if (Array.isArray(d)) {
      console.log(`Total: ${d.length} guild commands`);
      for (const c of d) {
        console.log(`  /${c.name} — ${(c.description || '').slice(0, 70)}`);
        for (const o of (c.options || [])) {
          if (o.type === 1) {
            const opts = (o.options || []).map(x => x.name + (x.required ? '*' : '')).join(', ');
            console.log(`     └─ /${o.name} [${opts}] — ${(o.description || '').slice(0, 60)}`);
          }
        }
      }
    } else {
      console.log('err:', JSON.stringify(d).slice(0, 300));
    }
  });

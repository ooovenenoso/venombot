// Use the bot's bridge directly to send a command. This calls the same
// rce.sendCommand that the message handler would call. If the bot's manager
// is alive and connected, the message event should fire on the bot's manager
// and the rce-event handler should post to the receiver webhook.
import { rce } from '/root/rustbridge-bot/dist/rce/bridge.js';
import { getDatabase } from '/root/rustbridge-bot/dist/db/connection.js';

const db = getDatabase();
const srv = db.prepare('SELECT * FROM servers WHERE id=?').get('otalb');
console.log('sending say through BOT bridge to', srv.id);
try {
  const out = await rce.sendCommand(srv.guild_id, srv.id, 'say "hello from inside the bot process"');
  console.log('sendCommand returned:', String(out ?? '<undefined>'));
} catch (e) {
  console.log('sendCommand error:', e.message);
}
process.exit(0);
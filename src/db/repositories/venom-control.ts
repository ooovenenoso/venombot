import { getDatabase } from '../connection.js';

export type VenomControlCenter = {
  guildId: string;
  channelId: string;
  messageId: string;
  lastRenderedAt: string;
  lastError: string | null;
};

function mapRow(row: any): VenomControlCenter {
  return {
    guildId: String(row.guild_id),
    channelId: String(row.channel_id),
    messageId: String(row.message_id),
    lastRenderedAt: String(row.last_rendered_at),
    lastError: row.last_error == null ? null : String(row.last_error),
  };
}

export function getVenomControlCenter(guildId: string): VenomControlCenter | null {
  const row = getDatabase().prepare('SELECT * FROM venom_control_centers WHERE guild_id=?').get(guildId);
  return row ? mapRow(row) : null;
}

export function upsertVenomControlCenter(guildId: string, channelId: string, messageId: string): VenomControlCenter {
  getDatabase().prepare(
    `INSERT INTO venom_control_centers(guild_id,channel_id,message_id,last_rendered_at)
     VALUES(?,?,?,datetime('now'))
     ON CONFLICT(guild_id) DO UPDATE SET
       channel_id=excluded.channel_id,message_id=excluded.message_id,last_rendered_at=datetime('now'),
       last_error=NULL,updated_at=datetime('now')`,
  ).run(guildId, channelId, messageId);
  return getVenomControlCenter(guildId)!;
}

export function clearVenomControlCenter(guildId: string, error?: string | null): void {
  if (error) {
    getDatabase().prepare(
      "UPDATE venom_control_centers SET last_error=?,updated_at=datetime('now') WHERE guild_id=?",
    ).run(error.slice(0, 500), guildId);
  } else {
    getDatabase().prepare('DELETE FROM venom_control_centers WHERE guild_id=?').run(guildId);
  }
}

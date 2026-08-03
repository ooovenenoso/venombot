import { getDatabase } from '../connection.js';
export type PlayerCountChannel={guildId:string;serverId:string;channelId:string};
const map=(r:any):PlayerCountChannel=>({guildId:r.guild_id,serverId:r.server_id,channelId:r.channel_id});
export function getPlayerCountChannel(guildId:string,serverId:string):PlayerCountChannel|undefined{const r=getDatabase().prepare('SELECT * FROM player_count_channels WHERE guild_id=? AND server_id=?').get(guildId,serverId);return r?map(r):undefined}
export function listPlayerCountChannels():PlayerCountChannel[]{return (getDatabase().prepare('SELECT * FROM player_count_channels').all() as any[]).map(map)}
export function upsertPlayerCountChannel(row:PlayerCountChannel):void{getDatabase().prepare(`INSERT INTO player_count_channels(guild_id,server_id,channel_id) VALUES(?,?,?) ON CONFLICT(guild_id,server_id) DO UPDATE SET channel_id=excluded.channel_id,updated_at=datetime('now')`).run(row.guildId,row.serverId,row.channelId)}
export function removePlayerCountChannel(guildId:string,serverId:string):boolean{return getDatabase().prepare('DELETE FROM player_count_channels WHERE guild_id=? AND server_id=?').run(guildId,serverId).changes>0}

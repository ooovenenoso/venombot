import { getDatabase } from '../connection.js';

export type LockdownState = 'registered' | 'grace' | 'active' | 'expiring' | 'expired' | 'disabled' | 'error';
export type LockdownConfig = {
  guildId: string; serverId: string; enabled: boolean; notificationChannelId: string | null;
  radiusM: number; durationMin: number; graceMin: number; warningMin: number;
};
export type LockdownZone = {
  id: number; guildId: string; serverId: string; teamId: string; ownerIngameName: string;
  zoneName: string; x: number; y: number; z: number; radiusM: number; state: LockdownState;
  enabled: boolean; graceExpiresAt: string | null; activatedAt: string | null;
  warningAt: string | null; expiresAt: string | null; lastOnlineAt: string | null;
};
const mapConfig = (r: any): LockdownConfig => ({ guildId:r.guild_id,serverId:r.server_id,enabled:r.enabled===1,notificationChannelId:r.notification_channel_id??null,radiusM:r.radius_m,durationMin:r.duration_min,graceMin:r.grace_min,warningMin:r.warning_min });
const mapZone = (r: any): LockdownZone => ({ id:r.id,guildId:r.guild_id,serverId:r.server_id,teamId:r.team_id,ownerIngameName:r.owner_ingame_name,zoneName:r.zone_name,x:r.x,y:r.y,z:r.z,radiusM:r.radius_m,state:r.state,enabled:r.enabled===1,graceExpiresAt:r.grace_expires_at??null,activatedAt:r.activated_at??null,warningAt:r.warning_at??null,expiresAt:r.expires_at??null,lastOnlineAt:r.last_online_at??null });

export function getLockdownConfig(guildId:string,serverId:string):LockdownConfig {
  const db=getDatabase();
  db.prepare('INSERT OR IGNORE INTO lockdown_config(guild_id,server_id) VALUES(?,?)').run(guildId,serverId);
  return mapConfig(db.prepare('SELECT * FROM lockdown_config WHERE guild_id=? AND server_id=?').get(guildId,serverId));
}
export function updateLockdownConfig(guildId:string,serverId:string, patch:Partial<Pick<LockdownConfig,'enabled'|'notificationChannelId'|'radiusM'|'durationMin'|'graceMin'|'warningMin'>>):LockdownConfig {
  getLockdownConfig(guildId,serverId);
  const cols:Record<string,string>={enabled:'enabled',notificationChannelId:'notification_channel_id',radiusM:'radius_m',durationMin:'duration_min',graceMin:'grace_min',warningMin:'warning_min'};
  const entries=Object.entries(patch).filter(([,v])=>v!==undefined);
  if(entries.length) getDatabase().prepare(`UPDATE lockdown_config SET ${entries.map(([k])=>`${cols[k]}=?`).join(',')} WHERE guild_id=? AND server_id=?`).run(...entries.map(([k,v])=>k==='enabled'?(v?1:0):v),guildId,serverId);
  return getLockdownConfig(guildId,serverId);
}
export function createLockdownZone(input:Omit<LockdownZone,'id'|'state'|'enabled'|'graceExpiresAt'|'activatedAt'|'warningAt'|'expiresAt'|'lastOnlineAt'>):LockdownZone {
  const r=getDatabase().prepare(`INSERT INTO lockdown_zones(guild_id,server_id,team_id,owner_ingame_name,zone_name,x,y,z,radius_m) VALUES(?,?,?,?,?,?,?,?,?)`).run(input.guildId,input.serverId,input.teamId,input.ownerIngameName,input.zoneName,input.x,input.y,input.z,input.radiusM);
  return getLockdownZoneById(Number(r.lastInsertRowid))!;
}
export const getLockdownZoneById=(id:number):LockdownZone|undefined=>{const r=getDatabase().prepare('SELECT * FROM lockdown_zones WHERE id=?').get(id);return r?mapZone(r):undefined};
export const getLockdownZoneByTeam=(guildId:string,serverId:string,teamId:string):LockdownZone|undefined=>{const r=getDatabase().prepare('SELECT * FROM lockdown_zones WHERE guild_id=? AND server_id=? AND team_id=?').get(guildId,serverId,teamId);return r?mapZone(r):undefined};
export const listLockdownZones=(guildId?:string,serverId?:string):LockdownZone[]=>{let sql='SELECT * FROM lockdown_zones WHERE 1=1';const a:any[]=[];if(guildId){sql+=' AND guild_id=?';a.push(guildId)}if(serverId){sql+=' AND server_id=?';a.push(serverId)}return (getDatabase().prepare(sql+' ORDER BY id').all(...a) as any[]).map(mapZone)};
export function setLockdownState(id:number,state:LockdownState,dates:{graceExpiresAt?:string|null;activatedAt?:string|null;warningAt?:string|null;expiresAt?:string|null;lastOnlineAt?:string|null}={}):LockdownZone|undefined {
  const z=getLockdownZoneById(id);if(!z)return;
  const value=(key:keyof typeof dates,current:string|null)=>Object.prototype.hasOwnProperty.call(dates,key)?dates[key]??null:current;
  getDatabase().prepare(`UPDATE lockdown_zones SET state=?,grace_expires_at=?,activated_at=?,warning_at=?,expires_at=?,last_online_at=?,updated_at=datetime('now') WHERE id=?`).run(state,value('graceExpiresAt',z.graceExpiresAt),value('activatedAt',z.activatedAt),value('warningAt',z.warningAt),value('expiresAt',z.expiresAt),value('lastOnlineAt',z.lastOnlineAt),id);
  return getLockdownZoneById(id);
}
export function removeLockdownZone(id:number):boolean{return getDatabase().prepare('DELETE FROM lockdown_zones WHERE id=?').run(id).changes>0}
export function setMemberOnline(guildId:string,serverId:string,teamId:string,ign:string,online:boolean):void {getDatabase().prepare(`INSERT INTO lockdown_team_members(guild_id,server_id,team_id,ingame_name,online) VALUES(?,?,?,?,?) ON CONFLICT(guild_id,server_id,ingame_name) DO UPDATE SET team_id=excluded.team_id,online=excluded.online,updated_at=datetime('now')`).run(guildId,serverId,teamId,ign,online?1:0)}
export function countOnlineMembers(guildId:string,serverId:string,teamId:string):number{return Number((getDatabase().prepare('SELECT COUNT(*) n FROM lockdown_team_members WHERE guild_id=? AND server_id=? AND team_id=? AND online=1').get(guildId,serverId,teamId) as any).n)}
export function recordLockdownEvent(z:Pick<LockdownZone,'guildId'|'serverId'|'id'|'teamId'>,eventType:string,actor?:string,details?:unknown):void {getDatabase().prepare('INSERT INTO lockdown_events(guild_id,server_id,zone_id,team_id,event_type,actor,details_json) VALUES(?,?,?,?,?,?,?)').run(z.guildId,z.serverId,z.id,z.teamId,eventType,actor??null,details?JSON.stringify(details):null)}
export function zonesOverlapping(guildId:string,serverId:string,x:number,y:number,z:number,radius:number,margin=5):LockdownZone[] {return listLockdownZones(guildId,serverId).filter(q=>Math.hypot(q.x-x,q.y-y,q.z-z)<q.radiusM+radius+margin)}

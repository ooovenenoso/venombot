import { RCEEvent } from 'rce.js';
import type { ModuleContext } from '../index.js';
import { LockdownManager } from './manager.js';
import {
  handleLockdownAdminCommand,handleLockdownAutocomplete,handleLockdownCommand,
  lockdownAdminCommandData,lockdownCommandData,
} from './command.js';

let manager:LockdownManager;
function serverScope(raw:any):{guildId:string;serverId:string}|null{const identifier=raw?.server?.identifier??raw?.serverIdentifier;if(!identifier)return null;const [guildId,serverId]=String(identifier).split(':',2);return guildId&&serverId?{guildId,serverId}:null}
function scope(raw:any):{guildId:string;serverId:string;ign:string}|null{const server=serverScope(raw),ign=raw?.player?.ign??raw?.ign;return server&&ign?{...server,ign:String(ign)}:null}
export function register(ctx:ModuleContext):void{
 manager=new LockdownManager(ctx.client);
 ctx.addCommand('lockdown',lockdownCommandData,(i)=>handleLockdownCommand(i,manager));
 ctx.addCommand('lockdown-admin',lockdownAdminCommandData,(i)=>handleLockdownAdminCommand(i,manager));
 ctx.addAutocomplete('lockdown',handleLockdownAutocomplete);ctx.addAutocomplete('lockdown-admin',handleLockdownAutocomplete);
 ctx.rce.on(RCEEvent.PlayerJoined,async raw=>{const s=scope(raw);if(s)await manager.memberOnline(s.guildId,s.serverId,s.ign)});
 ctx.rce.on(RCEEvent.PlayerLeft,async raw=>{const s=scope(raw);if(s)await manager.memberOffline(s.guildId,s.serverId,s.ign)});
 ctx.rce.on(RCEEvent.PlayerListUpdated,async raw=>{const s=serverScope(raw);if(!s)return;for(const p of raw?.joined??[])if(p?.ign)await manager.memberOnline(s.guildId,s.serverId,String(p.ign));for(const p of raw?.left??[])if(p?.ign)await manager.memberOffline(s.guildId,s.serverId,String(p.ign))});
 const restore=()=>setTimeout(()=>void manager.restore(),15_000);if(ctx.client.isReady())restore();else ctx.client.once('clientReady',restore);
 ctx.log.info('Lockdown module registered');
}
export { LockdownManager } from './manager.js';

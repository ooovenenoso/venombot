import { RCEEvent } from 'rce.js';
import type { ModuleContext } from '../index.js';
import { handlePlayerCountAutocomplete,handlePlayerCountCommand,playerCountCommandData } from './command.js';
import { PlayerCountManager } from './manager.js';
function scope(raw:any){const id=raw?.server?.identifier;if(!id)return null;const [guildId,serverId]=String(id).split(':',2);return guildId&&serverId?{guildId,serverId}:null}
export function register(ctx:ModuleContext):void{const manager=new PlayerCountManager(ctx.client);ctx.addCommand('pop',playerCountCommandData,i=>handlePlayerCountCommand(i,manager));ctx.addAutocomplete('pop',handlePlayerCountAutocomplete);ctx.rce.on(RCEEvent.ServerInfoUpdated,async raw=>{const s=scope(raw);if(s&&raw.info)await manager.updateFromInfo(s.guildId,s.serverId,raw.info)});ctx.rce.on(RCEEvent.PlayerListUpdated,async raw=>{const s=scope(raw);if(s)await manager.updateFromStored(s.guildId,s.serverId,(raw.players??[]).filter((p:any)=>p?.isOnline!==false).length)});const restore=()=>void manager.restore();if(ctx.client.isReady())restore();else ctx.client.once('clientReady',restore);ctx.log.info('player-count module registered')}
export { PlayerCountManager } from './manager.js';

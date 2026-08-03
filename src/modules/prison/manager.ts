import { escapeQuotes } from '../../discord/escape.js';
import { completeSentenceReturn,getActiveSentence,getPendingReturn,getPrisonConfig,getPrisoner,listActiveSentences,listDueSentences,listEnabledPrisons,listPendingReturns,listPrisonConfigs,listPrisoners,markSentencePendingReturn } from '../../db/repositories/prison.js';
import { enqueueCommand } from '../command-queue.js';
import { createZoneCommand,deleteZoneCommand,editZoneCommand,infoZoneCommand,printPlayerPosition,sendZoneCommand } from '../lockdown/rce-adapter.js';
const key=(g:string,s:string,n:string)=>`${g}:${s}:${n.toLowerCase()}`;
const scope=(g:string,s:string)=>`${g}:${s}`;
export const PRISON_ZONE_COLORS={enabled:'(255,0,0)',disabled:'(255,255,0)'} as const;
export const prisonZoneName=(s:string)=>`prison_${s.replace(/[^a-z0-9]/gi,'').toLowerCase()}`;
export class PrisonManager{
 private online=new Map<string,Set<string>>();private suppressed=new Map<string,number>();private timer:NodeJS.Timeout;private releaseTimer:NodeJS.Timeout;private returning=new Set<number>();
 constructor(){this.timer=setInterval(()=>void this.enforceAll(),30_000);this.timer.unref();this.releaseTimer=setInterval(()=>void this.releaseDue(),10_000);this.releaseTimer.unref()}
 async applyZone(g:string,s:string){const c=getPrisonConfig(g,s);if(c.x===null||c.y===null||c.z===null)return;const name=prisonZoneName(s),color=c.enabled?PRISON_ZONE_COLORS.enabled:PRISON_ZONE_COLORS.disabled;for(const [setting,value] of [['enabled',1],['showarea',1],['color',color],['radiationdamage',0],['allowbuildingdamage',c.enabled?0:1]] as const)await sendZoneCommand(g,s,editZoneCommand(name,setting,value))}
 async reconcileZone(g:string,s:string){const c=getPrisonConfig(g,s);if(c.x===null||c.y===null||c.z===null)return;const name=prisonZoneName(s),info=await sendZoneCommand(g,s,infoZoneCommand(name));if(!info||/not found|does not exist/i.test(info))await sendZoneCommand(g,s,createZoneCommand(name,{x:c.x,y:c.y,z:c.z},c.radius));await this.applyZone(g,s)}
 async recreateZone(g:string,s:string){const c=getPrisonConfig(g,s);if(c.x===null||c.y===null||c.z===null)return;const name=prisonZoneName(s);await sendZoneCommand(g,s,deleteZoneCommand(name));await sendZoneCommand(g,s,createZoneCommand(name,{x:c.x,y:c.y,z:c.z},c.radius));await this.applyZone(g,s)}
 async deleteZone(g:string,s:string){await sendZoneCommand(g,s,deleteZoneCommand(prisonZoneName(s)))}
 async restoreZones(){for(const c of listPrisonConfigs())await this.reconcileZone(c.guildId,c.serverId)}
 private onlineSet(g:string,s:string){const k=scope(g,s);let x=this.online.get(k);if(!x){x=new Set();this.online.set(k,x)}return x}
 private isOnline(g:string,s:string,name:string){return [...this.onlineSet(g,s)].some(n=>n.toLowerCase()===name.toLowerCase())}
 private async returnPlayer(sentence:{id:number;guildId:string;serverId:string;ingameName:string;returnX:number;returnY:number;returnZ:number}){if(this.returning.has(sentence.id))return;this.returning.add(sentence.id);try{await sendZoneCommand(sentence.guildId,sentence.serverId,`global.teleportpos ${sentence.returnX},${sentence.returnY},${sentence.returnZ} "${escapeQuotes(sentence.ingameName)}"`);completeSentenceReturn(sentence.id)}finally{this.returning.delete(sentence.id)}}
 async releaseDue(){for(const due of listDueSentences())markSentencePendingReturn(due.id);for(const pending of listPendingReturns())if(this.isOnline(pending.guildId,pending.serverId,pending.ingameName))await this.returnPlayer(pending).catch(()=>{})}
 releaseNow(g:string,s:string,name:string){const active=getActiveSentence(g,s,name);if(!active)return false;const pending=markSentencePendingReturn(active.id);if(pending&&this.isOnline(g,s,name))void this.returnPlayer(pending).catch(()=>{});return true}
 releaseAll(g:string,s:string){let count=0;for(const active of listActiveSentences(g,s)){const pending=markSentencePendingReturn(active.id);if(!pending)continue;count++;if(this.isOnline(g,s,pending.ingameName))void this.returnPlayer(pending).catch(()=>{})}return count}
 private teleport(g:string,s:string,name:string){const c=getPrisonConfig(g,s);if(!c.enabled||c.x===null||c.y===null||c.z===null||!getPrisoner(g,s,name))return false;this.suppressed.set(key(g,s,name),Date.now()+7000);enqueueCommand({guildId:g,serverId:s,cmd:`global.teleportpos ${c.x},${c.y},${c.z} "${escapeQuotes(name)}"`});return true}
 playerJoined(g:string,s:string,name:string){this.onlineSet(g,s).add(name);const pending=getPendingReturn(g,s,name);if(pending){void this.returnPlayer(pending).catch(()=>{});return true}return this.teleport(g,s,name)}
 playerLeft(g:string,s:string,name:string){for(const n of this.onlineSet(g,s))if(n.toLowerCase()===name.toLowerCase())this.onlineSet(g,s).delete(n)}
 playerRespawned(g:string,s:string,name:string){if((this.suppressed.get(key(g,s,name))??0)>Date.now())return false;return this.teleport(g,s,name)}
 updatePlayers(g:string,s:string,players:any[]){const set=this.onlineSet(g,s);set.clear();for(const p of players??[]){const n=p?.ign??p?.name;if(n){const name=String(n);set.add(name);const pending=getPendingReturn(g,s,name);if(pending)void this.returnPlayer(pending).catch(()=>{})}}}
 sendNow(g:string,s:string,name:string){return this.teleport(g,s,name)}
 async enforceAll(){for(const c of listEnabledPrisons()){const prisoners=new Set(listPrisoners(c.guildId,c.serverId).map(p=>String(p.ingame_name).toLowerCase()));for(const name of this.onlineSet(c.guildId,c.serverId)){if(!prisoners.has(name.toLowerCase()))continue;const p=await printPlayerPosition(c.guildId,c.serverId,name);if(!p)continue;const distance=Math.hypot(p.x-c.x!,p.y-c.y!,p.z-c.z!);if(distance>c.radius)this.teleport(c.guildId,c.serverId,name)}}}
}

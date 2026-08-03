import { escapeQuotes } from '../../discord/escape.js';
import { clearWishGreedMark,finalizeWishIfDone,finishWishJob,listDueWishJobs,markWishGreed } from '../../db/repositories/i-wish.js';
import { rce } from '../../rce/bridge.js';
import { parsePosition } from '../lockdown/rce-adapter.js';
const q=(s:string)=>`"${escapeQuotes(s)}"`;
export const buildInjureCommand=(player:string)=>`global.injure ${q(player)}`;
export class WishExecutor{
 private timer:NodeJS.Timeout;private running=false;
 constructor(private isOnline:(g:string,s:string,p:string)=>boolean){this.timer=setInterval(()=>void this.tick(),2000);this.timer.unref?.()}
 stop(){clearInterval(this.timer)}
 async tick(){if(this.running)return;this.running=true;try{for(const row of listDueWishJobs(10))await this.execute(row)}finally{this.running=false}}
 private async position(g:string,s:string,p:string){const out=await rce.sendCommand(g,s,`server.printpos ${q(p)}`),pos=parsePosition(out??'');if(!pos)throw new Error(`Could not locate ${p}.`);return pos}
 private async injure(row:any,player:string){markWishGreed(row.guild_id,row.server_id,player,Number(row.wish_id),300);try{return await rce.sendCommand(row.guild_id,row.server_id,buildInjureCommand(player))}catch(e){clearWishGreedMark(row.guild_id,row.server_id,player);throw e}}
 private async execute(row:any){const p=JSON.parse(row.validated_payload_json),targets=[p.target,p.player,p.destinationPlayer,p.nearPlayer].filter(Boolean);if(targets.some((x:string)=>!this.isOnline(row.guild_id,row.server_id,x)))return;try{let out:string|undefined;if(p.type==='injure')out=await this.injure(row,p.player);else if(p.type==='give_item')out=await rce.sendCommand(row.guild_id,row.server_id,`inventory.giveto ${q(p.target)} ${q(p.item)} ${p.amount}`);else if(p.type==='give_kit')out=await rce.sendCommand(row.guild_id,row.server_id,`kit givetoplayer ${q(p.kit)} ${q(p.target)}`);else if(p.type==='teleport'){const d=await this.position(row.guild_id,row.server_id,p.destinationPlayer);out=await rce.sendCommand(row.guild_id,row.server_id,`global.teleportpos ${d.x} ${d.y} ${d.z} ${q(p.player)}`)}else if(p.type==='spawn_entity'){const d=await this.position(row.guild_id,row.server_id,p.nearPlayer),offset=(Number(row.sequence)%3-1)*2;out=await rce.sendCommand(row.guild_id,row.server_id,`entity.spawn ${p.entity} ${d.x+offset},${d.y+1},${d.z-offset}`)}else throw new Error('Unsupported validated action.');finishWishJob(row.id,'completed',out??'Command accepted')}catch(e){finishWishJob(row.id,'failed',e instanceof Error?e.message:String(e))}finally{finalizeWishIfDone(row.wish_id)}}
}

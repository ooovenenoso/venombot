import type { Client, TextBasedChannel } from 'discord.js';
import { EmbedBuilder } from 'discord.js';
import {
  countOnlineMembers, getLockdownConfig, getLockdownZoneById, listLockdownZones,
  recordLockdownEvent, setLockdownState, setMemberOnline, type LockdownState, type LockdownZone,
} from '../../db/repositories/lockdown.js';
import { createZoneCommand, editZoneCommand, findPlayerTeam, infoZoneCommand, sendZoneCommand } from './rce-adapter.js';

export const LOCKDOWN_VISUALS:Record<LockdownState,{rgb:string;color:number;label:string;buildingDamage:0|1}>={
  registered:{rgb:'(0,255,0)',color:0x00ff00,label:'Team online',buildingDamage:1},
  grace:{rgb:'(255,255,0)',color:0xffff00,label:'Activation pending',buildingDamage:1},
  active:{rgb:'(255,0,0)',color:0xff0000,label:'Offline protection active',buildingDamage:0},
  expiring:{rgb:'(255,165,0)',color:0xffa500,label:'Protection expires soon',buildingDamage:0},
  expired:{rgb:'(128,128,128)',color:0x808080,label:'Protection expired',buildingDamage:1},
  disabled:{rgb:'(255,255,255)',color:0xffffff,label:'Disabled',buildingDamage:1},
  error:{rgb:'(255,0,255)',color:0xff00ff,label:'Reconciliation error',buildingDamage:1},
};
const timers=new Map<number,NodeJS.Timeout[]>();
const iso=(ms:number)=>new Date(ms).toISOString();
export class LockdownManager {
  constructor(private client?:Client){}
  private clear(id:number){for(const t of timers.get(id)??[])clearTimeout(t);timers.delete(id)}
  async apply(zone:LockdownZone,state:LockdownState):Promise<void>{
    const v=LOCKDOWN_VISUALS[state];
    for(const [setting,value] of [['enabled',1],['showarea',1],['color',v.rgb],['radiationdamage',0],['allowbuildingdamage',v.buildingDamage]] as const)
      await sendZoneCommand(zone.guildId,zone.serverId,editZoneCommand(zone.zoneName,setting,value));
  }
  async notify(zone:LockdownZone,state:LockdownState):Promise<void>{
    const config=getLockdownConfig(zone.guildId,zone.serverId);if(!config.notificationChannelId||!this.client)return;
    const channel=await this.client.channels.fetch(config.notificationChannelId).catch(()=>null) as TextBasedChannel|null;
    if(!channel?.isSendable())return;
    const v=LOCKDOWN_VISUALS[state];
    await channel.send({embeds:[new EmbedBuilder().setTitle('Lockdown').setDescription(v.label).setColor(v.color).addFields({name:'Team',value:zone.teamId,inline:true},{name:'Owner',value:zone.ownerIngameName,inline:true},{name:'Zone',value:zone.zoneName}).setTimestamp()]});
  }
  async transition(id:number,state:LockdownState,dates:Parameters<typeof setLockdownState>[2]={},actor?:string):Promise<LockdownZone|undefined>{
    const zone=setLockdownState(id,state,dates);if(!zone)return;
    await this.apply(zone,state);recordLockdownEvent(zone,`state_${state}`,actor);await this.notify(zone,state);return zone;
  }
  async memberOnline(guildId:string,serverId:string,ign:string):Promise<void>{
    const team=await findPlayerTeam(guildId,serverId,ign);if(!team)return;setMemberOnline(guildId,serverId,team.teamId,ign,true);
    const z=listLockdownZones(guildId,serverId).find(x=>x.teamId===team.teamId);if(!z)return;
    this.clear(z.id);await this.transition(z.id,'registered',{graceExpiresAt:null,activatedAt:null,warningAt:null,expiresAt:null,lastOnlineAt:new Date().toISOString()},ign);
  }
  async memberOffline(guildId:string,serverId:string,ign:string):Promise<void>{
    const team=await findPlayerTeam(guildId,serverId,ign);if(!team)return;setMemberOnline(guildId,serverId,team.teamId,ign,false);
    const z=listLockdownZones(guildId,serverId).find(x=>x.teamId===team.teamId);if(!z||countOnlineMembers(guildId,serverId,team.teamId)>0)return;
    await this.beginGrace(z,ign);
  }
  async beginGrace(zone:LockdownZone,actor?:string):Promise<void>{
    const cfg=getLockdownConfig(zone.guildId,zone.serverId);if(!cfg.enabled||!zone.enabled)return;
    this.clear(zone.id);const at=Date.now()+cfg.graceMin*60000;await this.transition(zone.id,'grace',{graceExpiresAt:iso(at),activatedAt:null,warningAt:null,expiresAt:null},actor);
    timers.set(zone.id,[setTimeout(()=>void this.activate(zone.id),Math.max(0,at-Date.now()))]);
  }
  async activate(id:number):Promise<void>{
    const z=getLockdownZoneById(id);if(!z||countOnlineMembers(z.guildId,z.serverId,z.teamId)>0)return;
    const cfg=getLockdownConfig(z.guildId,z.serverId);const now=Date.now(),end=now+cfg.durationMin*60000,warn=Math.max(now,end-cfg.warningMin*60000);
    await this.transition(id,'active',{graceExpiresAt:null,activatedAt:iso(now),warningAt:iso(warn),expiresAt:iso(end)});
    this.clear(id);timers.set(id,[setTimeout(()=>void this.transition(id,'expiring'),Math.max(0,warn-Date.now())),setTimeout(()=>void this.expire(id),Math.max(0,end-Date.now()))]);
  }
  async expire(id:number):Promise<void>{this.clear(id);await this.transition(id,'expired',{graceExpiresAt:null});}
  async reconcile(zone:LockdownZone):Promise<void>{
    const info=await sendZoneCommand(zone.guildId,zone.serverId,infoZoneCommand(zone.zoneName));
    if(!info||/not found|does not exist/i.test(info)) {
      await sendZoneCommand(zone.guildId,zone.serverId,createZoneCommand(zone.zoneName,{x:zone.x,y:zone.y,z:zone.z},zone.radiusM));
      recordLockdownEvent(zone,'zone_recreated');
    }
    await this.apply(zone,zone.state);
    const now=Date.now();if(zone.expiresAt&&new Date(zone.expiresAt).getTime()<=now)await this.expire(zone.id);
    else if(zone.state==='grace'&&zone.graceExpiresAt){this.clear(zone.id);timers.set(zone.id,[setTimeout(()=>void this.activate(zone.id),Math.max(0,new Date(zone.graceExpiresAt).getTime()-now))]);}
    else if((zone.state==='active'||zone.state==='expiring')&&zone.expiresAt){const warn=zone.warningAt?new Date(zone.warningAt).getTime():now;this.clear(zone.id);timers.set(zone.id,[setTimeout(()=>void this.transition(zone.id,'expiring'),Math.max(0,warn-now)),setTimeout(()=>void this.expire(zone.id),Math.max(0,new Date(zone.expiresAt).getTime()-now))]);}
  }
  async restore():Promise<void>{for(const z of listLockdownZones())await this.reconcile(z).catch(async()=>{setLockdownState(z.id,'error');recordLockdownEvent(z,'reconcile_error')})}
}

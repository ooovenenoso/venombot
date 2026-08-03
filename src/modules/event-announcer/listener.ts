import { getEventAnnouncerConfig,getEventRule,recordEventAnnouncement,wasEventRecentlyAnnounced } from '../../db/repositories/event-announcer.js';
import { enqueueCommand } from '../command-queue.js';
import { eventByRceName } from './catalog.js';
import { eventSayCommand,formatEventAnnouncement } from './formatter.js';
export type EventHandleStatus='announced'|'disabled'|'duplicate'|'unknown'|'startup_suppressed';
export class EventAnnouncerListener{
 private readonly startedAt=Date.now();
 handle(guildId:string,serverId:string,rceEventName:string):EventHandleStatus{
  const event=eventByRceName(rceEventName);if(!event){recordEventAnnouncement({guildId,serverId,eventKey:'unknown',rceEventName,status:'unknown'});return 'unknown'}
  const config=getEventAnnouncerConfig(guildId,serverId),rule=getEventRule(guildId,serverId,event.key),message=formatEventAnnouncement(event,{color:rule.color,message:rule.customMessage});
  if(!config.enabled||!rule.enabled){recordEventAnnouncement({guildId,serverId,eventKey:event.key,rceEventName,status:'disabled',message});return 'disabled'}
  if(event.detection==='state'&&Date.now()-this.startedAt<60_000){recordEventAnnouncement({guildId,serverId,eventKey:event.key,rceEventName,status:'startup_suppressed',message});return 'startup_suppressed'}
  if(wasEventRecentlyAnnounced(guildId,serverId,event.key,Date.now()-event.dedupeSeconds*1000)){recordEventAnnouncement({guildId,serverId,eventKey:event.key,rceEventName,status:'duplicate',message});return 'duplicate'}
  enqueueCommand({guildId,serverId,cmd:eventSayCommand(event,{color:rule.color,message:rule.customMessage})});recordEventAnnouncement({guildId,serverId,eventKey:event.key,rceEventName,status:'announced',message,announced:true,dedupeKey:`${event.key}:${Math.floor(Date.now()/(event.dedupeSeconds*1000))}`});return 'announced'
 }
}

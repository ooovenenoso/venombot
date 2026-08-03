import { RCEEvent } from 'rce.js';
import type { ModuleContext } from '../index.js';
import { eventsAdminCommandData,eventsAutocomplete,eventsPublicCommandData,handleEventsAdmin,handleEventsPublic } from './command.js';
import { EventAnnouncerListener } from './listener.js';
export function register(ctx:ModuleContext){const listener=new EventAnnouncerListener();ctx.addCommand('events-admin',eventsAdminCommandData,handleEventsAdmin);ctx.addAutocomplete('events-admin',eventsAutocomplete);ctx.addCommand('events',eventsPublicCommandData,handleEventsPublic);ctx.addAutocomplete('events',eventsAutocomplete);ctx.rce.on(RCEEvent.EventStart,(payload:any)=>{const id=payload?.server?.identifier;if(!id)return;const [guildId,serverId]=String(id).split(':',2);if(guildId&&serverId)listener.handle(guildId,serverId,String(payload.event??''))});ctx.log.info('Event Announcer module registered')}
export { EventAnnouncerListener } from './listener.js';

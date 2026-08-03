import { beforeEach,describe,expect,it } from 'vitest';
import { existsSync,unlinkSync } from 'node:fs';
import { closeDatabase,initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { getEventAnnouncerConfig,getEventRule,lastEventAnnouncement,setEventAnnouncerEnabled,setEventRule } from '~/db/repositories/event-announcer.js';
import { EVENT_CATALOG,eventByRceName } from '~/modules/event-announcer/catalog.js';
import { eventsAdminCommandData,eventsPublicCommandData } from '~/modules/event-announcer/command.js';
import { eventSayCommand,formatEventAnnouncement,sanitizeEventMessage } from '~/modules/event-announcer/formatter.js';
import { EventAnnouncerListener } from '~/modules/event-announcer/listener.js';
const DB='/tmp/rb-events.sqlite',g='guild',s='server';
beforeEach(()=>{closeDatabase();if(existsSync(DB))unlinkSync(DB);runMigrations(initDatabase(DB))});
describe('Event Announcer',()=>{
 it('defines the exact 11 RCE-supported events with valid unique colors and names',()=>{expect(EVENT_CATALOG).toHaveLength(11);expect(new Set(EVENT_CATALOG.map(e=>e.rceName)).size).toBe(11);expect(new Set(EVENT_CATALOG.map(e=>e.key)).size).toBe(11);for(const e of EVENT_CATALOG)expect(e.color).toMatch(/^#[0-9A-F]{6}$/);expect(eventByRceName('Bradley APC Debris')?.key).toBe('bradley_debris');expect(eventByRceName('Bradley') as any).toBeUndefined()});
 it('formats safe Unity Rich Text and prevents custom tag injection',()=>{const e=EVENT_CATALOG[0];expect(formatEventAnnouncement(e)).toContain('<color=#55CFFF><b>[AIRDROP]</b></color>');expect(formatEventAnnouncement(e,{test:true})).toContain('[EVENT TEST]');expect(sanitizeEventMessage('<size=99>boom</size>\nnext')).toBe('size=99 boom /size next');expect(eventSayCommand(e)).toMatch(/^global\.say "/)});
 it('starts disabled and stores per-event overrides',()=>{expect(getEventAnnouncerConfig(g,s).enabled).toBe(false);setEventAnnouncerEnabled(g,s,true,'admin');expect(getEventAnnouncerConfig(g,s).enabled).toBe(true);expect(getEventRule(g,s,'airdrop')).toEqual({enabled:true,color:null,customMessage:null});setEventRule(g,s,'airdrop',{enabled:false,color:'#FFFFFF',customMessage:'Custom'},'admin');expect(getEventRule(g,s,'airdrop')).toEqual({enabled:false,color:'#FFFFFF',customMessage:'Custom'})});
 it('announces direct events once, deduplicates repeats, and suppresses state snapshots at startup',()=>{const l=new EventAnnouncerListener();expect(l.handle(g,s,'Airdrop')).toBe('disabled');setEventAnnouncerEnabled(g,s,true,'admin');expect(l.handle(g,s,'Airdrop')).toBe('announced');expect(l.handle(g,s,'Airdrop')).toBe('duplicate');expect(l.handle(g,s,'Bradley APC Debris')).toBe('startup_suppressed');expect(l.handle(g,s,'Imaginary Event')).toBe('unknown');expect(lastEventAnnouncement(g,s)?.status).toBe('unknown')});
 it('registers protected admin controls and a regular status command',()=>{expect(eventsAdminCommandData.default_member_permissions).toBe('0');expect((eventsAdminCommandData.options as any[]).map(x=>x.name)).toEqual(['enable','disable','status','configure','reset','list','test']);expect(eventsPublicCommandData.default_member_permissions).toBeUndefined();expect((eventsPublicCommandData.options as any[]).map(x=>x.name)).toEqual(['status'])})
});

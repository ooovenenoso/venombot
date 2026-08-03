import { escapeQuotes } from '../../discord/escape.js';
import type { EventDefinition } from './catalog.js';
export function validHexColor(value:string){return /^#[0-9A-F]{6}$/i.test(value)}
export function sanitizeEventMessage(value:string){return value.replace(/[<>\r\n]/g,' ').replace(/\s+/g,' ').trim().slice(0,300)}
export function formatEventAnnouncement(event:EventDefinition,options:{color?:string|null;message?:string|null;test?:boolean}={}){const color=options.color&&validHexColor(options.color)?options.color.toUpperCase():event.color,message=sanitizeEventMessage(options.message||event.message),prefix=options.test?'<color=#AAAAAA><b>[EVENT TEST]</b></color> ':'';return `${prefix}<color=${color}><b>[${event.label}]</b></color> <color=#FFFFFF>${message}</color>`}
export function eventSayCommand(event:EventDefinition,options:{color?:string|null;message?:string|null;test?:boolean}={}){return `global.say "${escapeQuotes(formatEventAnnouncement(event,options))}"`}

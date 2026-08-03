import { rce } from '../../rce/bridge.js';
import { escapeQuotes } from '../../discord/escape.js';

export type Position = { x:number;y:number;z:number };
export type TeamInfo = { teamId:string; leader:string|null };
const q=(s:string)=>`"${escapeQuotes(s)}"`;
export function parsePosition(text:string):Position|null {const m=text.match(/\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/);return m?{x:+m[1],y:+m[2],z:+m[3]}:null}
export function parseTeamInfo(text:string,player:string):TeamInfo|null {if(/no team/i.test(text))return null;const id=text.match(/Team ID\s*:\s*(\d+)/i)?.[1]??text.match(/Team\s+(\d+)\s+member list/i)?.[1];if(!id||id==='0')return null;const line=text.replaceAll('\\n','\n').split('\n').find(l=>l.toLowerCase().includes(player.toLowerCase()));return {teamId:id,leader:Boolean(line&&/\(leader/i.test(line))?player:null}}
export async function findPlayerTeam(guildId:string,serverId:string,player:string):Promise<TeamInfo|null>{const out=await rce.sendCommand(guildId,serverId,`relationshipmanager.findplayerteam ${q(player)}`);return parseTeamInfo(out??'',player)}
export async function printPlayerPosition(guildId:string,serverId:string,player:string):Promise<Position|null>{const out=await rce.sendCommand(guildId,serverId,`server.printpos ${q(player)}`);return parsePosition(out??'')}
export async function sendZoneCommand(guildId:string,serverId:string,command:string):Promise<string|undefined>{return rce.sendCommand(guildId,serverId,command)}
export function createZoneCommand(name:string,p:Position,radius:number):string{return `zones.createcustomzone ${q(name)} (${p.x},${p.y},${p.z}) 0 Sphere ${radius} 1 1 0 1 1`}
export function editZoneCommand(name:string,setting:string,value:string|number):string{return `zones.editcustomzone ${q(name)} ${setting} ${value}`}
export function deleteZoneCommand(name:string):string{return `zones.deletecustomzone ${q(name)}`}
export function infoZoneCommand(name:string):string{return `zones.customzoneinfo ${q(name)}`}
export function safeZoneName(serverId:string,teamId:string):string{return `lockdown_${serverId.replace(/[^a-z0-9]/gi,'').toLowerCase()}_${teamId}`}

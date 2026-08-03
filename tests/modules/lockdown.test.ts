import { describe,expect,it,vi,beforeEach } from 'vitest';
const sent:string[]=[];
vi.mock('~/modules/lockdown/rce-adapter.js',async original=>{const actual=await original<typeof import('~/modules/lockdown/rce-adapter.js')>();return {...actual,sendZoneCommand:vi.fn(async(_g:string,_s:string,c:string)=>{sent.push(c);return 'ok'})}});
import { createZoneCommand,editZoneCommand,parsePosition,parseTeamInfo,safeZoneName } from '~/modules/lockdown/rce-adapter.js';
import { LOCKDOWN_VISUALS,LockdownManager } from '~/modules/lockdown/manager.js';
import { lockdownAdminCommandData,lockdownCommandData } from '~/modules/lockdown/command.js';
import { RCEIntent } from 'rce.js';
import { SERVER_INTENTS } from '~/rce/bridge.js';
beforeEach(()=>sent.length=0);
describe('Lockdown production contract',()=>{
 it('enables rce.js player-list polling so join and leave events exist',()=>expect(SERVER_INTENTS).toContain(RCEIntent.PlayerList));
 it('matches official Custom Zones create syntax',()=>{expect(createZoneCommand('lockdown_main_42',{x:1,y:2,z:-3},20)).toBe('zones.createcustomzone "lockdown_main_42" (1,2,-3) 0 Sphere 20 1 1 0 1 1');expect(editZoneCommand('x','showarea',1)).toBe('zones.editcustomzone "x" showarea 1')});
 it('parses printpos and team leader responses',()=>{expect(parsePosition('Position: ( 1.5, 20, -3.25 )')).toEqual({x:1.5,y:20,z:-3.25});expect(parseTeamInfo('Team ID: 42\\nAlice [1] (Leader)\\nBob [2]','Alice')).toEqual({teamId:'42',leader:'Alice'});expect(parseTeamInfo('no team','Alice')).toBeNull()});
 it('uses stable sanitized zone names',()=>expect(safeZoneName('Main!','123')).toBe('lockdown_main_123'));
 it('keeps the sphere visible and maps team state to color/protection',async()=>{const m=new LockdownManager();const zone:any={id:1,guildId:'g',serverId:'s',teamId:'42',ownerIngameName:'Alice',zoneName:'lockdown_s_42',x:0,y:0,z:0,radiusM:20,state:'registered',enabled:true};for(const state of ['registered','grace','active','expiring','expired'] as const){sent.length=0;await m.apply(zone,state);expect(sent).toContain('zones.editcustomzone "lockdown_s_42" showarea 1');expect(sent).toContain(`zones.editcustomzone "lockdown_s_42" color ${LOCKDOWN_VISUALS[state].rgb}`);expect(sent).toContain(`zones.editcustomzone "lockdown_s_42" allowbuildingdamage ${LOCKDOWN_VISUALS[state].buildingDamage}`)}});
 it('exposes regular and admin slash surfaces with server autocomplete',()=>{expect(lockdownCommandData.options?.map((x:any)=>x.name)).toEqual(['setup','status','remove']);expect(lockdownAdminCommandData.options?.map((x:any)=>x.name)).toEqual(['config','list','reconcile']);for(const cmd of [lockdownCommandData,lockdownAdminCommandData])for(const sub of cmd.options??[]){const server=(sub as any).options.find((x:any)=>x.name==='server');expect(server).toMatchObject({required:true,autocomplete:true})}});
});

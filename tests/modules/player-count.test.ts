import { beforeEach,describe,expect,it } from 'vitest';
import { existsSync,unlinkSync } from 'node:fs';
import { closeDatabase,initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { getPlayerCountChannel,listPlayerCountChannels,removePlayerCountChannel,upsertPlayerCountChannel } from '~/db/repositories/player-count.js';
import { parsePopulation,playerCountName } from '~/modules/player-count/manager.js';
import { playerCountCommandData } from '~/modules/player-count/command.js';
import { RCEIntent } from 'rce.js';
import { SERVER_INTENTS } from '~/rce/bridge.js';
const DB='/tmp/rb-player-count-test.sqlite';beforeEach(()=>{closeDatabase();if(existsSync(DB))unlinkSync(DB);runMigrations(initDatabase(DB))});
describe('player count channel',()=>{
 it('persists one channel per guild/server',()=>{upsertPlayerCountChannel({guildId:'g',serverId:'s',channelId:'c1'});expect(getPlayerCountChannel('g','s')?.channelId).toBe('c1');upsertPlayerCountChannel({guildId:'g',serverId:'s',channelId:'c2'});expect(listPlayerCountChannels()).toEqual([{guildId:'g',serverId:'s',channelId:'c2'}]);expect(removePlayerCountChannel('g','s')).toBe(true)});
 it('formats real online, queued and free-slot values in English',()=>{const p=parsePopulation({Players:12,Queued:3,MaxPlayers:100});expect(p).toEqual({online:12,queued:3,max:100});expect(playerCountName(p!)).toBe('🟢 12 online・🟡 3 queued・🔴 88 free')});
 it('supports player-list online override while retaining server queue/capacity',()=>expect(parsePopulation({Players:12,Queued:3,MaxPlayers:100},14)).toEqual({online:14,queued:3,max:100}));
 it('polls both player list and server info',()=>{expect(SERVER_INTENTS).toContain(RCEIntent.PlayerList);expect(SERVER_INTENTS).toContain(RCEIntent.ServerInfo)});
 it('exposes only admin-disabled create/remove/status with required server autocomplete',()=>{expect(playerCountCommandData.default_member_permissions).toBe('0');expect(playerCountCommandData.options?.map((x:any)=>x.name)).toEqual(['create','remove','status']);for(const sub of playerCountCommandData.options??[]){expect((sub as any).options[0]).toMatchObject({name:'server',required:true,autocomplete:true})}});
});

import { beforeEach, describe, expect, it } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  countOnlineMembers,createLockdownZone,getLockdownConfig,getLockdownZoneByTeam,
  setLockdownState,setMemberOnline,updateLockdownConfig,zonesOverlapping,
} from '~/db/repositories/lockdown.js';
const DB='/tmp/rb-lockdown-test.sqlite';
beforeEach(()=>{closeDatabase();if(existsSync(DB))unlinkSync(DB);runMigrations(initDatabase(DB))});
describe('lockdown repository',()=>{
 it('creates defaults and patches bounded operational config',()=>{expect(getLockdownConfig('g','s')).toMatchObject({enabled:true,radiusM:20,durationMin:480,graceMin:10,warningMin:60});expect(updateLockdownConfig('g','s',{radiusM:25,graceMin:15})).toMatchObject({radiusM:25,graceMin:15})});
 it('roundtrips a unique team sphere and state dates',()=>{const z=createLockdownZone({guildId:'g',serverId:'s',teamId:'42',ownerIngameName:'Alice',zoneName:'lockdown_s_42',x:1,y:2,z:3,radiusM:20});expect(getLockdownZoneByTeam('g','s','42')?.state).toBe('registered');const active=setLockdownState(z.id,'active',{activatedAt:'2026-01-01',expiresAt:'2026-01-02'});expect(active).toMatchObject({state:'active',activatedAt:'2026-01-01'});expect(setLockdownState(z.id,'registered',{activatedAt:null,expiresAt:null})).toMatchObject({activatedAt:null,expiresAt:null})});
 it('persists member online counts and detects 3D overlap with margin',()=>{createLockdownZone({guildId:'g',serverId:'s',teamId:'42',ownerIngameName:'Alice',zoneName:'lockdown_s_42',x:0,y:0,z:0,radiusM:20});setMemberOnline('g','s','42','Alice',true);expect(countOnlineMembers('g','s','42')).toBe(1);setMemberOnline('g','s','42','Alice',false);expect(countOnlineMembers('g','s','42')).toBe(0);expect(zonesOverlapping('g','s',44,0,0,20)).toHaveLength(1);expect(zonesOverlapping('g','s',46,0,0,20)).toHaveLength(0)});
});

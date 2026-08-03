import { RCEEvent } from 'rce.js';
import type { ModuleContext } from '../index.js';
import { economyAdminCommandData,economyAutocomplete,economyCommandData,handleEconomy,handleEconomyAdmin } from './command.js';
import { getEconomyConfig,rewardKill } from '../../db/repositories/economy.js';
import { resolveParticipant } from '../killfeed/classifier.js';

export function register(ctx:ModuleContext){
  ctx.addCommand('economy',economyCommandData,handleEconomy);
  ctx.addCommand('economy-admin',economyAdminCommandData,handleEconomyAdmin);
  ctx.addAutocomplete('economy',economyAutocomplete);
  ctx.addAutocomplete('economy-admin',economyAutocomplete);
  ctx.rce.on(RCEEvent.PlayerKill,async raw=>{
    try{
      const id=raw?.server?.identifier;if(!id)return;
      const [g,s]=String(id).split(':',2);if(!g||!s||!getEconomyConfig(g,s).enabled)return;
      const [killer,victim]=await Promise.all([resolveParticipant(g,s,raw.killer),resolveParticipant(g,s,raw.victim)]);
      if(killer.type!=='Player'||victim.type!=='Player'||!killer.ign||!victim.ign||!killer.discordId)return;
      const result=rewardKill({guildId:g,serverId:s,killer:killer.ign,victim:victim.ign,discordId:killer.discordId,at:Date.now()});
      ctx.log.info({module:'economy',killer:killer.ign,victim:victim.ign,...result},'economy kill processed');
    }catch(error){ctx.log.error({error},'economy kill processing failed')}
  });
  ctx.log.info('economy module registered');
}

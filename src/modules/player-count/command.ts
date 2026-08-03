import { SlashCommandBuilder,type AutocompleteInteraction,type ChatInputCommandInteraction } from 'discord.js';
import { requireAuthz } from '../../discord/authz.js';
import { getPlayerCountChannel } from '../../db/repositories/player-count.js';
import { getServer,listServers } from '../../db/repositories/servers.js';
import { rce } from '../../rce/bridge.js';
import { PlayerCountManager } from './manager.js';
const server=(o:any)=>o.setName('server').setDescription('Rust server').setRequired(true).setAutocomplete(true);
export const playerCountCommandData=new SlashCommandBuilder().setName('pop').setDescription('Manage the Rust player population voice channel').setDefaultMemberPermissions(0)
 .addSubcommand(s=>s.setName('create').setDescription('Create the locked population voice channel').addStringOption(server))
 .addSubcommand(s=>s.setName('remove').setDescription('Delete the population voice channel').addStringOption(server))
 .addSubcommand(s=>s.setName('status').setDescription('Show the configured population channel').addStringOption(server)).toJSON();
export async function handlePlayerCountAutocomplete(i:AutocompleteInteraction){const q=String(i.options.getFocused()).toLowerCase();return i.respond(listServers(i.guildId??'').filter(s=>`${s.id} ${s.label}`.toLowerCase().includes(q)).slice(0,25).map(s=>({name:`${s.label} (${s.id})`,value:s.id})))}
export async function handlePlayerCountCommand(i:ChatInputCommandInteraction,manager:PlayerCountManager):Promise<void>{if(!(await requireAuthz(i,'admin')))return;const guild=i.guild,serverId=i.options.getString('server',true),sub=i.options.getSubcommand();if(!guild)return;if(!getServer(guild.id,serverId)){await i.reply({content:'Server not registered.',ephemeral:true});return}await i.deferReply({ephemeral:true});if(sub==='status'){const row=getPlayerCountChannel(guild.id,serverId);await i.editReply(row?`Population channel: <#${row.channelId}>`:'No population channel configured.');return}if(sub==='remove'){await i.editReply(await manager.remove(guild.id,serverId)?'Population channel removed.':'No population channel configured.');return}const channel=await manager.create(guild,serverId);const info=await rce.fetchInfo(guild.id,serverId).catch(()=>null);if(info&&typeof info==='object')await manager.updateFromInfo(guild.id,serverId,info as Record<string,unknown>);await i.editReply(`Population channel created: <#${channel.id}>\nIt is locked for voice connections and positioned at the top.`)}

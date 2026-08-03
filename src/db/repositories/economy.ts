import { createHash } from 'node:crypto';
import { getDatabase } from '../connection.js';
export type EconomyConfig={guildId:string;serverId:string;enabled:boolean;currencyName:string;rewardPlayerKill:number;dailyEarningCap:number;repeatVictimCooldownMin:number;linkedAccountRequired:boolean};
const cfg=(r:any):EconomyConfig=>({guildId:r.guild_id,serverId:r.server_id,enabled:r.enabled===1,currencyName:r.currency_name,rewardPlayerKill:r.reward_player_kill,dailyEarningCap:r.daily_earning_cap,repeatVictimCooldownMin:r.repeat_victim_cooldown_min,linkedAccountRequired:r.linked_account_required===1});
export function getEconomyConfig(g:string,s:string):EconomyConfig{const d=getDatabase();d.prepare('INSERT OR IGNORE INTO economy_config(guild_id,server_id) VALUES(?,?)').run(g,s);return cfg(d.prepare('SELECT * FROM economy_config WHERE guild_id=? AND server_id=?').get(g,s))}
export function updateEconomyConfig(g:string,s:string,p:Partial<EconomyConfig>):EconomyConfig{getEconomyConfig(g,s);const m:any={enabled:'enabled',currencyName:'currency_name',rewardPlayerKill:'reward_player_kill',dailyEarningCap:'daily_earning_cap',repeatVictimCooldownMin:'repeat_victim_cooldown_min',linkedAccountRequired:'linked_account_required'};const e=Object.entries(p).filter(([k,v])=>k in m&&v!==undefined);if(e.length)getDatabase().prepare(`UPDATE economy_config SET ${e.map(([k])=>`${m[k]}=?`).join(',')} WHERE guild_id=? AND server_id=?`).run(...e.map(([k,v])=>['enabled','linkedAccountRequired'].includes(k)?(v?1:0):v),g,s);return getEconomyConfig(g,s)}
export function getWallet(g:string,s:string,did:string){return getDatabase().prepare('SELECT * FROM economy_wallets WHERE guild_id=? AND server_id=? AND discord_id=?').get(g,s,did) as any|undefined}
export type BalanceAdjustment = {
  guildId: string;
  serverId: string;
  discordId: string;
  ingameName: string;
  amount: number;
  type: string;
  reason: string;
  key: string;
  actor?: string;
  referenceType?: string;
  referenceId?: string;
};

export type BalanceAdjustmentResult = {
  ledgerId: number;
  balanceBefore: number;
  balanceAfter: number;
  replayed: boolean;
};

export function adjustBalanceInTransaction(
  db: import('better-sqlite3').Database,
  input: BalanceAdjustment,
): BalanceAdjustmentResult {
  if (!Number.isSafeInteger(input.amount)) throw new Error('Balance amount must be a safe integer.');
  const prior = db.prepare(
    'SELECT id,balance_before,balance_after FROM economy_ledger WHERE idempotency_key=?',
  ).get(input.key) as { id: number; balance_before: number; balance_after: number } | undefined;
  if (prior) {
    return {
      ledgerId: Number(prior.id),
      balanceBefore: Number(prior.balance_before),
      balanceAfter: Number(prior.balance_after),
      replayed: true,
    };
  }
  db.prepare(
    'INSERT OR IGNORE INTO economy_wallets(guild_id,server_id,discord_id,ingame_name) VALUES(?,?,?,?)',
  ).run(input.guildId, input.serverId, input.discordId, input.ingameName);
  const wallet = db.prepare(
    'SELECT balance FROM economy_wallets WHERE guild_id=? AND server_id=? AND discord_id=?',
  ).get(input.guildId, input.serverId, input.discordId) as { balance: number };
  const balanceBefore = Number(wallet.balance);
  const balanceAfter = balanceBefore + input.amount;
  if (balanceAfter < 0) throw new Error('Insufficient balance.');
  db.prepare(`UPDATE economy_wallets
    SET ingame_name=?,balance=?,lifetime_earned=lifetime_earned+?,lifetime_spent=lifetime_spent+?,updated_at=datetime('now')
    WHERE guild_id=? AND server_id=? AND discord_id=?`
  ).run(
    input.ingameName, balanceAfter, Math.max(0, input.amount), Math.max(0, -input.amount),
    input.guildId, input.serverId, input.discordId,
  );
  const inserted = db.prepare(`INSERT INTO economy_ledger(
    guild_id,server_id,discord_id,ingame_name,amount,balance_before,balance_after,entry_type,reason,
    reference_type,reference_id,actor_discord_id,idempotency_key
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    input.guildId, input.serverId, input.discordId, input.ingameName, input.amount,
    balanceBefore, balanceAfter, input.type, input.reason, input.referenceType ?? null,
    input.referenceId ?? null, input.actor ?? null, input.key,
  );
  return {
    ledgerId: Number(inserted.lastInsertRowid),
    balanceBefore,
    balanceAfter,
    replayed: false,
  };
}

export function adjustBalance(input: BalanceAdjustment): number {
  const db = getDatabase();
  return db.transaction(() => adjustBalanceInTransaction(db, input).balanceAfter)();
}

export function listLedger(g:string,s:string,did:string,limit=10){return getDatabase().prepare('SELECT * FROM economy_ledger WHERE guild_id=? AND server_id=? AND discord_id=? ORDER BY id DESC LIMIT ?').all(g,s,did,limit) as any[]}
export function leaderboard(g:string,s:string,limit=10){return getDatabase().prepare('SELECT ingame_name,balance,lifetime_earned FROM economy_wallets WHERE guild_id=? AND server_id=? ORDER BY balance DESC LIMIT ?').all(g,s,limit) as any[]}
export function sumEarnedToday(g: string, s: string, did: string): number {
  const since = Date.now() - 86_400_000;
  const row = getDatabase()
    .prepare(
      `SELECT COALESCE(SUM(amount),0) AS total FROM economy_ledger
        WHERE guild_id=? AND server_id=? AND discord_id=?
          AND entry_type='kill_reward'
          AND CAST(strftime('%s', created_at) AS INTEGER)*1000 >= ?`,
    )
    .get(g, s, did, since) as { total: number } | undefined;
  return Number(row?.total ?? 0);
}
export function killFingerprint(g:string,s:string,k:string,v:string,at:number){return createHash('sha256').update(`${g}|${s}|${k.toLowerCase()}|${v.toLowerCase()}|${Math.floor(at/10000)}`).digest('hex')}
export function rewardKill(input:{guildId:string;serverId:string;killer:string;victim:string;discordId:string;at:number}):{decision:string;reward:number;balance?:number}{const d=getDatabase(),c=getEconomyConfig(input.guildId,input.serverId),fingerprint=killFingerprint(input.guildId,input.serverId,input.killer,input.victim,input.at);return d.transaction(()=>{const old=d.prepare('SELECT decision,reward FROM economy_kill_receipts WHERE fingerprint=?').get(fingerprint) as any;if(old)return old;if(!c.enabled)return receipt('economy_disabled',0);if(input.killer.toLowerCase()===input.victim.toLowerCase())return receipt('self_kill',0);const pair=d.prepare('SELECT last_reward_at FROM economy_kill_pairs WHERE guild_id=? AND server_id=? AND killer_name=? AND victim_name=?').get(input.guildId,input.serverId,input.killer.toLowerCase(),input.victim.toLowerCase()) as any;if(pair&&input.at-pair.last_reward_at<c.repeatVictimCooldownMin*60000)return receipt('pair_cooldown',0);const since=input.at-86400000;const earned=Number((d.prepare(`SELECT COALESCE(SUM(amount),0) n FROM economy_ledger WHERE guild_id=? AND server_id=? AND discord_id=? AND entry_type='kill_reward' AND CAST(strftime('%s',created_at) AS INTEGER)*1000>=?`).get(input.guildId,input.serverId,input.discordId,since) as any).n);const reward=Math.max(0,Math.min(c.rewardPlayerKill,c.dailyEarningCap-earned));if(!reward)return receipt('daily_cap',0);const balance=adjustBalance({guildId:input.guildId,serverId:input.serverId,discordId:input.discordId,ingameName:input.killer,amount:reward,type:'kill_reward',reason:`PvP kill: ${input.victim}`,key:`kill:${fingerprint}`});d.prepare(`INSERT INTO economy_kill_pairs VALUES(?,?,?,?,?) ON CONFLICT(guild_id,server_id,killer_name,victim_name) DO UPDATE SET last_reward_at=excluded.last_reward_at`).run(input.guildId,input.serverId,input.killer.toLowerCase(),input.victim.toLowerCase(),input.at);receipt('rewarded',reward);return {decision:'rewarded',reward,balance};function receipt(decision:string,reward:number){d.prepare('INSERT INTO economy_kill_receipts(fingerprint,guild_id,server_id,killer_name,victim_name,reward,decision) VALUES(?,?,?,?,?,?,?)').run(fingerprint,input.guildId,input.serverId,input.killer,input.victim,reward,decision);return {decision,reward}}})()}

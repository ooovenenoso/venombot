import { EmbedBuilder } from 'discord.js';
import type { EconomyConfig } from '../../db/repositories/economy.js';

type WalletRow = {
  balance: number;
  lifetime_earned: number;
  lifetime_spent: number;
};

type LedgerRow = {
  amount: number;
  reason: string;
  balance_after: number;
  entry_type: string;
};

type LeaderboardRow = {
  ingame_name: string;
  balance: number;
  lifetime_earned: number;
};

type LinkedAccount = { ingameName: string; platform: string } | null;

export function buildEconomyStatusEmbed(cfg: EconomyConfig): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle('Economy · Status')
    .setColor(cfg.enabled ? 0x55cc55 : 0x999999)
    .addFields(
      { name: 'Server', value: `\`${cfg.serverId}\``, inline: true },
      { name: 'Status', value: cfg.enabled ? 'Enabled' : 'Disabled', inline: true },
      { name: 'Currency', value: cfg.currencyName, inline: true },
      { name: 'Kill reward', value: `${cfg.rewardPlayerKill} ${cfg.currencyName}`, inline: true },
      { name: 'Daily cap', value: `${cfg.dailyEarningCap} ${cfg.currencyName}`, inline: true },
      { name: 'Same-victim cooldown', value: `${cfg.repeatVictimCooldownMin} min`, inline: true },
    );
}

export function buildEconomyBalanceEmbed(input: {
  cfg: EconomyConfig;
  linked: LinkedAccount;
  wallet: WalletRow | null;
  earnedToday: number;
}): EmbedBuilder {
  const { cfg, linked, wallet, earnedToday } = input;
  if (!linked) {
    return new EmbedBuilder()
      .setTitle('Economy · Balance')
      .setColor(0xcc5555)
      .setDescription('Your Discord is not linked to a Rust account yet. Use `/link create` to link your IGN, then try again.')
      .addFields({ name: 'Server', value: `\`${cfg.serverId}\``, inline: true });
  }
  const balance = wallet?.balance ?? 0;
  const earned = wallet?.lifetime_earned ?? 0;
  const spent = wallet?.lifetime_spent ?? 0;
  const dailyLeft = Math.max(0, cfg.dailyEarningCap - earnedToday);
  return new EmbedBuilder()
    .setTitle('Economy · Balance')
    .setColor(0x55aaff)
    .setDescription(`Linked as **${linked.ingameName}** (${linked.platform}).`)
    .addFields(
      { name: 'Balance', value: `**${balance} ${cfg.currencyName}**`, inline: true },
      { name: 'Earned today', value: `${earnedToday} / ${cfg.dailyEarningCap} ${cfg.currencyName}`, inline: true },
      { name: 'Daily left', value: `${dailyLeft} ${cfg.currencyName}`, inline: true },
      { name: 'Lifetime earned', value: `${earned} ${cfg.currencyName}`, inline: true },
      { name: 'Lifetime spent', value: `${spent} ${cfg.currencyName}`, inline: true },
      { name: 'Server', value: `\`${cfg.serverId}\``, inline: true },
    );
}

function describeEntryType(type: string): string {
  switch (type) {
    case 'kill_reward':
      return 'PvP kill';
    case 'shop_purchase':
      return 'Shop';
    case 'agentsupport_purchase':
      return 'AgentSupport';
    case 'admin_add':
      return 'Admin grant';
    case 'admin_remove':
      return 'Admin remove';
    default:
      return type;
  }
}

export function buildEconomyHistoryEmbed(input: { cfg: EconomyConfig; rows: LedgerRow[] }): EmbedBuilder {
  const { cfg, rows } = input;
  if (!rows.length) {
    return new EmbedBuilder()
      .setTitle('Economy · History')
      .setColor(0x999999)
      .setDescription(`No ${cfg.currencyName} transactions yet. Earn them with PvP kills or ask an admin.`);
  }
  const lines = rows.map((r) => {
    const sign = r.amount > 0 ? '+' : '';
    const tag = describeEntryType(r.entry_type);
    const reason = (r.reason ?? '').slice(0, 80);
    return `${sign}${r.amount} ${cfg.currencyName} · ${tag} — ${reason} · balance ${r.balance_after}`;
  });
  return new EmbedBuilder()
    .setTitle('Economy · History')
    .setColor(0x55aaff)
    .setDescription(lines.join('\n').slice(0, 1800));
}

export function buildEconomyLeaderboardEmbed(input: { cfg: EconomyConfig; rows: LeaderboardRow[] }): EmbedBuilder {
  const { cfg, rows } = input;
  if (!rows.length) {
    return new EmbedBuilder()
      .setTitle('Economy · Leaderboard')
      .setColor(0x999999)
      .setDescription('No wallets yet.');
  }
  const lines = rows.map((r, i) => `${i + 1}. **${r.ingame_name}** — ${r.balance} ${cfg.currencyName} (lifetime ${r.lifetime_earned})`);
  return new EmbedBuilder()
    .setTitle('Economy · Leaderboard')
    .setColor(0xaa66ff)
    .setDescription(lines.join('\n').slice(0, 1800));
}

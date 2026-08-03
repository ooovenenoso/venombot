import { describe, expect, it } from 'vitest';
import {
  buildEconomyBalanceEmbed,
  buildEconomyHistoryEmbed,
  buildEconomyLeaderboardEmbed,
  buildEconomyStatusEmbed,
} from '~/modules/economy/embeds.js';
import type { EconomyConfig } from '~/db/repositories/economy.js';

const baseCfg: EconomyConfig = {
  guildId: 'g',
  serverId: 's',
  enabled: true,
  currencyName: 'Credits',
  rewardPlayerKill: 100,
  dailyEarningCap: 1000,
  repeatVictimCooldownMin: 30,
  linkedAccountRequired: true,
};

describe('economy embeds', () => {
  it('renders the balance embed with totals and link hint', () => {
    const embed = buildEconomyBalanceEmbed({
      cfg: baseCfg,
      linked: { ingameName: 'Alice', platform: 'xbox' },
      wallet: { balance: 1300, lifetime_earned: 2000, lifetime_spent: 700 },
      earnedToday: 250,
    });
    const data = embed.toJSON();
    expect(data.title).toBe('Economy · Balance');
    expect(JSON.stringify(data.fields)).toContain('1300');
    expect(JSON.stringify(data.fields)).toContain('2000');
    expect(JSON.stringify(data.fields)).toContain('700');
    expect(JSON.stringify(data.fields)).toContain('1000');
    expect(JSON.stringify(data.description)).toContain('Alice');
  });

  it('renders the unlinked balance embed', () => {
    const embed = buildEconomyBalanceEmbed({ cfg: baseCfg, linked: null, wallet: null, earnedToday: 0 });
    const data = embed.toJSON();
    expect(JSON.stringify(data.description)).toContain('linked');
  });

  it('renders the history embed with the latest entries', () => {
    const embed = buildEconomyHistoryEmbed({
      cfg: baseCfg,
      rows: [
        { amount: 200, reason: 'PvP kill: Bob', balance_after: 1300, entry_type: 'kill_reward' },
        { amount: -500, reason: 'Shop order #123', balance_after: 1100, entry_type: 'shop_purchase' },
        { amount: -300, reason: 'AgentSupport proposal agp_xyz', balance_after: 1600, entry_type: 'agentsupport_purchase' },
      ],
    });
    const data = embed.toJSON();
    expect(data.title).toBe('Economy · History');
    expect(JSON.stringify(data.description)).toContain('PvP kill: Bob');
    expect(JSON.stringify(data.description)).toContain('Shop order #123');
    expect(JSON.stringify(data.description)).toContain('AgentSupport');
  });

  it('renders the leaderboard embed', () => {
    const embed = buildEconomyLeaderboardEmbed({
      cfg: baseCfg,
      rows: [
        { ingame_name: 'Alice', balance: 5000, lifetime_earned: 8000 },
        { ingame_name: 'Bob', balance: 1500, lifetime_earned: 2000 },
      ],
    });
    const data = embed.toJSON();
    expect(data.title).toBe('Economy · Leaderboard');
    expect(JSON.stringify(data.description)).toContain('Alice');
    expect(JSON.stringify(data.description)).toContain('Bob');
    expect(JSON.stringify(data.description)).toContain('Credits');
  });

  it('renders the status embed', () => {
    const embed = buildEconomyStatusEmbed(baseCfg);
    const data = embed.toJSON();
    expect(data.title).toBe('Economy · Status');
    expect(JSON.stringify(data.fields)).toContain('Credits');
  });
});

/**
 * Repository for `kits_rules` and `kits_redemptions`.
 *
 * kits_rules
 * ==========
 * A "kit rule" ties one quickchat enum (e.g. NEED_Food) on one
 * (guild, server) to a `kit givetoplayer <kit_name> <player>`
 * invocation, with a per-user cooldown and an optional account-link
 * gate. The schema mirrors the broadcasts/scheduled-commands pair:
 * a primary table for definitions, a satellite table for runtime
 * state (cooldown bookkeeping).
 *
 * kits_redemptions
 * ================
 * One row per delivered kit. The cooldown check is the latest
 * row ordered by `redeemed_at DESC`, indexed
 * (rule_id, player_name, redeemed_at DESC).
 */
import { getDatabase } from '../connection.js';

export type NoticeChannel = 'TEAM' | 'SERVER' | 'LOCAL';

export type KitRuleRow = {
  id: number;
  guildId: string;
  serverId: string;
  kitName: string;
  triggerQuickchat: string;
  cooldownMin: number;
  requiresLink: boolean;
  enabled: boolean;
  onRedeemSay: string | null;
  onCooldownSay: string | null;
  noticeChannel: NoticeChannel;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type KitRuleInput = {
  guildId: string;
  serverId: string;
  kitName: string;
  triggerQuickchat: string;
  cooldownMin: number;
  requiresLink: boolean;
  onRedeemSay: string | null;
  onCooldownSay: string | null;
  noticeChannel: NoticeChannel;
  createdBy: string;
};

export type KitRulePatch = Partial<{
  kitName: string;
  triggerQuickchat: string;
  cooldownMin: number;
  requiresLink: boolean;
  enabled: boolean;
  onRedeemSay: string | null;
  onCooldownSay: string | null;
  noticeChannel: NoticeChannel;
}>;

function rowToKitRule(row: unknown): KitRuleRow {
  const r = row as Record<string, unknown>;
  return {
    id: r.id as number,
    guildId: r.guild_id as string,
    serverId: r.server_id as string,
    kitName: r.kit_name as string,
    triggerQuickchat: r.trigger_quickchat as string,
    cooldownMin: r.cooldown_min as number,
    requiresLink: (r.requires_link as number) === 1,
    enabled: (r.enabled as number) === 1,
    onRedeemSay: (r.on_redeem_say as string | null) ?? null,
    onCooldownSay: (r.on_cooldown_say as string | null) ?? null,
    noticeChannel: r.notice_channel as NoticeChannel,
    createdBy: r.created_by as string,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

export function insertKitRule(input: KitRuleInput): number {
  const db = getDatabase();
  const info = db
    .prepare(
      `INSERT INTO kits_rules
         (guild_id, server_id, kit_name, trigger_quickchat,
          cooldown_min, requires_link, enabled, on_redeem_say,
          on_cooldown_say, notice_channel, created_by,
          created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
    )
    .run(
      input.guildId,
      input.serverId,
      input.kitName,
      input.triggerQuickchat,
      input.cooldownMin,
      input.requiresLink ? 1 : 0,
      input.onRedeemSay,
      input.onCooldownSay,
      input.noticeChannel,
      input.createdBy,
    );
  return info.lastInsertRowid as number;
}

export function getKitRuleById(id: number): KitRuleRow | null {
  const db = getDatabase();
  const row = db.prepare('SELECT * FROM kits_rules WHERE id = ?').get(id);
  return row ? rowToKitRule(row) : null;
}

export function listKitRulesForServer(
  guildId: string,
  serverId: string,
): KitRuleRow[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM kits_rules
       WHERE guild_id = ? AND server_id = ?
       ORDER BY trigger_quickchat`,
    )
    .all(guildId, serverId);
  return rows.map(rowToKitRule);
}

export function listKitRulesForGuild(guildId: string): KitRuleRow[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM kits_rules
       WHERE guild_id = ?
       ORDER BY server_id, trigger_quickchat`,
    )
    .all(guildId);
  return rows.map(rowToKitRule);
}

/** Hot-path lookup for the QuickChat listener. */
export function getActiveKitRuleByTrigger(
  guildId: string,
  serverId: string,
  triggerQuickchat: string,
): KitRuleRow | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT * FROM kits_rules
       WHERE guild_id = ? AND server_id = ? AND trigger_quickchat = ?
         AND enabled = 1`,
    )
    .get(guildId, serverId, triggerQuickchat);
  return row ? rowToKitRule(row) : null;
}

/**
 * Like `getActiveKitRuleByTrigger` but ignores the `enabled` flag.
 * Used by the trigger to distinguish "no rule for this quickchat"
 * from "the rule exists but is paused".
 */
export function getKitRuleByTrigger(
  guildId: string,
  serverId: string,
  triggerQuickchat: string,
): KitRuleRow | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT * FROM kits_rules
       WHERE guild_id = ? AND server_id = ? AND trigger_quickchat = ?`,
    )
    .get(guildId, serverId, triggerQuickchat);
  return row ? rowToKitRule(row) : null;
}

export function patchKitRule(id: number, patch: KitRulePatch): KitRuleRow | null {
  const db = getDatabase();
  const current = getKitRuleById(id);
  if (!current) return null;
  const kitName = patch.kitName ?? current.kitName;
  const triggerQuickchat = patch.triggerQuickchat ?? current.triggerQuickchat;
  const cooldownMin = patch.cooldownMin ?? current.cooldownMin;
  const requiresLink =
    patch.requiresLink === undefined
      ? current.requiresLink
      : patch.requiresLink;
  const enabled = patch.enabled === undefined ? current.enabled : patch.enabled;
  const onRedeemSay =
    patch.onRedeemSay === undefined ? current.onRedeemSay : patch.onRedeemSay;
  const onCooldownSay =
    patch.onCooldownSay === undefined
      ? current.onCooldownSay
      : patch.onCooldownSay;
  const noticeChannel = patch.noticeChannel ?? current.noticeChannel;
  db.prepare(
    `UPDATE kits_rules
     SET kit_name = ?, trigger_quickchat = ?, cooldown_min = ?,
         requires_link = ?, enabled = ?, on_redeem_say = ?,
         on_cooldown_say = ?, notice_channel = ?,
         updated_at = datetime('now')
     WHERE id = ?`,
  ).run(
    kitName,
    triggerQuickchat,
    cooldownMin,
    requiresLink ? 1 : 0,
    enabled ? 1 : 0,
    onRedeemSay,
    onCooldownSay,
    noticeChannel,
    id,
  );
  return getKitRuleById(id);
}

export function deleteKitRule(id: number): boolean {
  const db = getDatabase();
  const r = db.prepare('DELETE FROM kits_rules WHERE id = ?').run(id);
  return r.changes > 0;
}

export function setKitRuleEnabled(id: number, enabled: boolean): KitRuleRow | null {
  return patchKitRule(id, { enabled });
}

// ────────────────────── Redemptions ──────────────────────

/** Most recent redemption for `player_name` against a rule. */
export function getLastRedemptionForPlayer(
  ruleId: number,
  playerName: string,
): { redeemedAt: number } | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT redeemed_at AS redeemedAt FROM kits_redemptions
       WHERE rule_id = ? AND player_name = ?
       ORDER BY redeemed_at DESC
       LIMIT 1`,
    )
    .get(ruleId, playerName);
  if (!row) return null;
  return { redeemedAt: (row as Record<string, unknown>).redeemedAt as number };
}

export function recordKitRedemption(
  ruleId: number,
  guildId: string,
  serverId: string,
  playerName: string,
  now: number = Date.now(),
): number {
  const db = getDatabase();
  const info = db
    .prepare(
      `INSERT INTO kits_redemptions
         (rule_id, guild_id, server_id, player_name, redeemed_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(ruleId, guildId, serverId, playerName, now);
  return info.lastInsertRowid as number;
}

/** Cheap GC: drop redemptions older than `cutoff` for one rule. */
export function cleanupRedemptions(ruleId: number, cutoff: number): number {
  const db = getDatabase();
  const r = db
    .prepare('DELETE FROM kits_redemptions WHERE rule_id = ? AND redeemed_at < ?')
    .run(ruleId, cutoff);
  return r.changes;
}

import { getDatabase } from '../../db/connection.js';

export type LinkedPlatform = 'ps' | 'xbox';

export type LinkedAccount = {
  guildId: string;
  serverId: string;
  discordId: string;
  discordTag: string;
  ingameName: string;
  platform: LinkedPlatform;
  createdAt: string;
  updatedAt: string;
};

export type LinkedAccountInput = {
  guildId: string;
  serverId: string;
  discordId: string;
  discordTag: string;
  ingameName: string;
  platform: LinkedPlatform;
};

export class LinkedAccountExistsError extends Error {
  constructor(
    public readonly existing: { discordId: string; discordTag: string },
  ) {
    super(
      `ign already linked to a different discord user (${existing.discordTag})`,
    );
    this.name = 'LinkedAccountExistsError';
  }
}

/**
 * Upsert a (discord, server) → ingame mapping. The same discord user
 * re-linking to a different ign on the same server overwrites the row.
 *
 * Throws LinkedAccountExistsError if the target ingame_name is already
 * linked to a different discord user on the same server. The caller
 * should surface this to the user as a clear "someone else has that ign"
 * error and offer an unlink workflow.
 */
export function upsertLinkedAccount(input: LinkedAccountInput): LinkedAccount {
  const db = getDatabase();
  const row = db
    .prepare(
      'SELECT discord_id, discord_tag FROM linked_accounts WHERE guild_id=? AND server_id=? AND ingame_name=?',
    )
    .get(input.guildId, input.serverId, input.ingameName) as
    | { discord_id: string; discord_tag: string }
    | undefined;

  if (row && row.discord_id !== input.discordId) {
    throw new LinkedAccountExistsError({
      discordId: row.discord_id,
      discordTag: row.discord_tag,
    });
  }

  db.prepare(
    `INSERT INTO linked_accounts
       (guild_id, server_id, discord_id, discord_tag, ingame_name, platform, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(guild_id, server_id, discord_id) DO UPDATE SET
       ingame_name = excluded.ingame_name,
       discord_tag = excluded.discord_tag,
       platform    = excluded.platform,
       updated_at  = datetime('now')`,
  ).run(
    input.guildId,
    input.serverId,
    input.discordId,
    input.discordTag,
    input.ingameName,
    input.platform,
  );

  return getLinkedAccount(input.guildId, input.serverId, input.discordId)!;
}

export function unlinkByDiscord(
  guildId: string,
  serverId: string,
  discordId: string,
): boolean {
  const db = getDatabase();
  const r = db
    .prepare(
      'DELETE FROM linked_accounts WHERE guild_id=? AND server_id=? AND discord_id=?',
    )
    .run(guildId, serverId, discordId);
  return r.changes > 0;
}

export function getLinkedAccount(
  guildId: string,
  serverId: string,
  discordId: string,
): LinkedAccount | undefined {
  const db = getDatabase();
  const row = db
    .prepare(
      'SELECT * FROM linked_accounts WHERE guild_id=? AND server_id=? AND discord_id=?',
    )
    .get(guildId, serverId, discordId) as Record<string, unknown> | undefined;
  return row ? toLinkedAccount(row) : undefined;
}

/**
 * Look up by ingame_name — used by the kits trigger to validate
 * that the player who just emitted a quickchat is the same as the
 * discord identity that linked the IGN. Returns the linked discord
 * account iff one exists for this (guild, server, ign).
 */
export function getLinkedAccountByIngameName(
  guildId: string,
  serverId: string,
  ingameName: string,
): LinkedAccount | undefined {
  const db = getDatabase();
  const row = db
    .prepare(
      'SELECT * FROM linked_accounts WHERE guild_id=? AND server_id=? AND ingame_name=?',
    )
    .get(guildId, serverId, ingameName) as Record<string, unknown> | undefined;
  return row ? toLinkedAccount(row) : undefined;
}

export function listLinkedAccounts(
  guildId: string,
  serverId: string,
): LinkedAccount[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      'SELECT * FROM linked_accounts WHERE guild_id=? AND server_id=? ORDER BY ingame_name',
    )
    .all(guildId, serverId) as Array<Record<string, unknown>>;
  return rows.map(toLinkedAccount);
}

/**
 * Lists every server where the given discord user has a linked account.
 * Used by `/link status` (no server arg) to summarize all links at once.
 */
export function listLinkedAccountsForUser(
  guildId: string,
  discordId: string,
): LinkedAccount[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      'SELECT * FROM linked_accounts WHERE guild_id=? AND discord_id=? ORDER BY server_id, ingame_name',
    )
    .all(guildId, discordId) as Array<Record<string, unknown>>;
  return rows.map(toLinkedAccount);
}

function toLinkedAccount(row: Record<string, unknown>): LinkedAccount {
  return {
    guildId: row.guild_id as string,
    serverId: row.server_id as string,
    discordId: row.discord_id as string,
    discordTag: row.discord_tag as string,
    ingameName: row.ingame_name as string,
    platform: row.platform as LinkedPlatform,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

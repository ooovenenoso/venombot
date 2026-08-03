/**
 * Classify a kill participant (victim or killer) coming from the rce.js
 * PlayerKill event payload.
 *
 * The rce.js library has a `getKill(ign)` helper and a `playerKillData`
 * table covering 97+ entities (NPCs, traps, vehicles, etc). The
 * payload's `type` field is one of `Player | Npc | Entity | Natural`
 * and is reliable, but the `id` can be null for `Player`/`Natural` and
 * the `name` may have display suffixes (e.g. `"bear (bear)"`). We use
 * the lib's getKill to normalise the entity id when the type is
 * `Entity` or `Npc`.
 *
 * The classifier also resolves the linked discord account (when any)
 * so the listener / messages layer can render @mentions without
 * re-querying per kill.
 */
import type { IKillPlayer, PlayerKillType } from 'rce.js';
import { getDatabase } from '../../db/connection.js';

export type KillType = 'Player' | 'Npc' | 'Entity' | 'Natural';

export type ClassifiedParticipant = {
  ign: string;
  type: KillType;
  /** Canonical entity id, or null for Player/Natural. */
  entityId: string | null;
  /** Linked discord user, or null. */
  discordId: string | null;
  discordTag: string | null;
  /**
   * SteamId exposed by rce.js's PlayerKill payload (when available).
   * Stable across renames, so it's the preferred key for the
   * `player_stats` table. Falls back to ign when absent.
   */
  steamId: string | null;
};

export async function classify(participant: IKillPlayer | null | undefined): Promise<ClassifiedParticipant> {
  const ign = String(participant?.name ?? '').trim() || '?';
  const type: KillType = (participant?.type as PlayerKillType | undefined) ?? 'Player';

  if (!participant) {
    return { ign, type, entityId: null, discordId: null, discordTag: null, steamId: null };
  }

  // rce.js exposes the player's SteamId in the `id` field when it's a
  // Player kill. We only treat it as a SteamId for Player/Natural
  // (where `id` is meant to be the user identifier); for Npc/Entity,
  // `id` is the canonical entity id.
  const steamId: string | null =
    type === 'Player' && typeof participant.id === 'string' && participant.id.length > 0
      ? participant.id
      : null;

  // For Entity / Npc, the lib's getKill is the canonical id + name
  // source. The gameserver sends kills with the raw entity id as the
  // name (e.g. "4646912" for a scientist, "boar" for a boar), so we
  // resolve through getKill to get the human-readable name.
  //
  // It can throw if the lib's internal data is malformed; we treat any
  // failure as "entity unknown" and fall back to the raw name.
  let entityId: string | null = null;
  let resolvedName: string | null = null;
  if (type === 'Entity' || type === 'Npc') {
    entityId = typeof participant.id === 'string' && participant.id.length > 0
      ? participant.id
      : null;
    try {
      // Lazily import the lib so tests that mock it don't have to load
      // the full rce.js module at parse time.
      const rce: any = await import('rce.js');
      const getKill = rce.getKill ?? rce.default?.getKill;
      if (typeof getKill === 'function') {
        const resolved = getKill(ign) as IKillPlayer | undefined;
        if (resolved) {
          if (typeof resolved.id === 'string' && resolved.id.length > 0) {
            entityId = resolved.id;
          }
          if (
            typeof resolved.name === 'string' &&
            resolved.name.length > 0 &&
            resolved.name !== ign
          ) {
            // Only swap when getKill gave us a more readable name.
            // For numeric scientists this turns "4646912" into
            // "Scientist"; for boars this turns "boar" into "Boar".
            resolvedName = resolved.name;
          }
        }
      }
    } catch {
      // keep fallback entityId
    }
  }

  const finalIgn = resolvedName ?? ign;
  return {
    ign: finalIgn,
    type,
    entityId,
    discordId: null,
    discordTag: null,
    steamId,
  };
}

/**
 * Resolve the linked discord account for a given ign on a given
 * server. Returns null when the ign is not linked. Cheap (one indexed
 * query); safe to call from the hot kill-event path.
 */
export function resolveDiscord(
  guildId: string,
  serverId: string,
  ign: string,
): { discordId: string; discordTag: string } | null {
  const row = getDatabase()
    .prepare(
      'SELECT discord_id, discord_tag FROM linked_accounts WHERE guild_id=? AND server_id=? AND ingame_name=?',
    )
    .get(guildId, serverId, ign) as
    | { discord_id: string; discord_tag: string }
    | undefined;
  if (!row) return null;
  return { discordId: row.discord_id, discordTag: row.discord_tag };
}

/**
 * Convenience: build a fully-resolved row for a participant, fetching
 * the discord link if any. The listener calls this for both victim and
 * killer on every kill.
 */
export async function resolveParticipant(
  guildId: string,
  serverId: string,
  participant: IKillPlayer | null | undefined,
): Promise<ClassifiedParticipant> {
  const base = await classify(participant);
  const link = resolveDiscord(guildId, serverId, base.ign);
  if (link) {
    base.discordId = link.discordId;
    base.discordTag = link.discordTag;
  }
  return base;
}

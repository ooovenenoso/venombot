/**
 * Decide whether a kill should be forwarded to the game server (RCE
 * `say`) and to the Discord receiver, based on the per-server optin
 * config.
 *
 * A "kill" here is anything where someone is dead — but we want to
 * surface the kinds that matter to players. The two shapes we keep:
 *
 *  1. **Someone kills a Player.** This covers PvP (Player→Player) and
 *     PvE deaths of humans (Player killed by Npc / Entity / Natural).
 *     Filtered by the corresponding optin flag (`pvp`, `pveNpc`,
 *     `pveEntity`, `pveNatural`).
 *
 *  2. **A Player kills an NPC.** This is the "scientist reward" case
 *     — Rust CE scientists appear as numeric ids in the killfeed
 *     (`4646912`, `7654321`, etc.) and rce.js classifies them as
 *     `Npc`. Players want to see when they take one down. Filtered
 *     by the `pveNpc` flag (treats NPC kills as a flavour of PvE).
 *     See https://rce.js docs for the detection rule (digits-only
 *     name → Scientist, Npc).
 *
 * We do NOT forward:
 *  - NPC-vs-NPC (wolves killing bears, etc.) — noise.
 *  - Entity-vs-Player (turret kills, vehicle kills) — these fall under
 *    shape #1 with `pveEntity`.
 *  - Anything where killer or victim is missing.
 */
import type { Optin } from './repository.js';
import type { KillType } from './classifier.js';

export function shouldForward(
  victimType: KillType,
  killerType: KillType,
  optin: Optin | null,
): boolean {
  if (!optin || !optin.enabled) return false;

  // Shape #1: a Player died. Pick the right optin flag by killer type.
  if (victimType === 'Player') {
    switch (killerType) {
      case 'Player':
        return optin.pvp;
      case 'Npc':
        return optin.pveNpc;
      case 'Entity':
        return optin.pveEntity;
      case 'Natural':
        return optin.pveNatural;
      default:
        return false;
    }
  }

  // Shape #2: a Player killed an NPC. This is the only NPC-side case
  // we forward — Npc/Npc is filtered out. We use pveNpc as the optin
  // because NPC deaths are the player-centric PvE view.
  if (victimType === 'Npc' && killerType === 'Player') {
    return optin.pveNpc;
  }

  // Everything else (Npc/Entity/Natural victims where killer isn't
  // a Player) is filtered out as noise.
  return false;
}

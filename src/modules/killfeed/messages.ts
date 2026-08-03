/**
 * Format kill events for the two destinations:
 *   - `formatSayLine`: Rich Text for the game server's `say` command.
 *     Rust CE renders Unity-style tags (`<color>`, `<b>`, `<size>`,
 *     `<i>`, `<u>`, `<s>`, `<mark>`, `<br>`) — see Rust CE console
 *     reference. We use `<color=#hex>` + `<b>` per kill type so the
 *     message pops in chat without being unreadable.
 *   - `formatKillLine`: enriched text for the Discord #killfeed
 *     webhook, with emojis and discord @mentions when the ign is linked.
 *
 * Also exports `emojiByEntity` for the emoji lookup table.
 */
import type { ClassifiedParticipant } from './classifier.js';
import { formatKd as formatKdRatio, type PlayerStatsRow } from '~/db/repositories/player-stats.js';

// ────────── emoji table ──────────

const EMOJI_BY_ENTITY: Record<string, string> = {
  // NPCs
  bear: '🐻',
  boar: '🐗',
  wolf: '🐺',
  bradley: '🎯',
  bradleyapc: '🎯',
  patrolhelicopter: '🚁',
  'patrolhelicopter.entity': '🚁',
  ch47: '🛩️',
  ch47scientists: '🛩️',
  'ch47scientists.entity': '🛩️',
  scientist: '🔬',
  // Traps / turrets
  guntrap: '🔫',
  guntrap_deployed: '🔫',
  autoturret: '🤖',
  autoturret_deployed: '🤖',
  teslacoil: '⚡',
  teslacoil_deployed: '⚡',
  flameturret: '🔥',
  flameturret_deployed: '🔥',
  flameturret_fireball: '🔥',
  sam_site: '🚀',
  sam_site_turret_deployed: '🚀',
  sam_static: '🚀',
  beartrap: '⚙️',
  landmine: '💣',
  spikes_floor: '⚙️',
  sentry_bandit: '🤖',
  sentry_bandit_static: '🤖',
  sentry_scientist: '🤖',
  sentry_scientist_static: '🤖',
  // Barricades / walls / doors
  barricade_wood: '🪵',
  barricade_metal: '🛡️',
  barricade_woodwire: '🪵',
  wall_external_high_stone: '🧱',
  wall_external_high_wood: '🪵',
  wall_external_high_ice: '🧊',
  wall_external_high_adobe: '🧱',
  icewall: '🧊',
  graveyardfence: '⚰️',
  gates_external_high_wood: '🚪',
  gates_external_high_stone: '🚪',
  gates_external_high_adobe: '🚪',
  // Vehicles
  hotairballoon: '🎈',
  minicopter: '🚁',
  'minicopter.entity': '🚁',
  attackhelicopter: '🚁',
  'attackhelicopter.entity': '🚁',
  scraptransporthelicopter: '🚁',
  submarinesolo: '🚢',
  'submarinesolo.entity': '🚢',
  submarineduo: '🚢',
  'submarineduo.entity': '🚢',
  rowboat: '🛶',
  cargoship: '🚢',
  cargoshipdynamic1: '🚢',
  cargoshipdynamic2: '🚢',
  // Fire
  campfire: '🔥',
  fireball: '🔥',
  fireball_small: '🔥',
  oilfireballsmall: '🔥',
  napalm: '🔥',
  // Natural causes
  thirst: '💧',
  hunger: '🍞',
  cold: '❄️',
  bleeding: '🩸',
  fall: '💥',
  drowned: '🌊',
  radiation: '☢️',
};

export function emojiByEntity(entityId: string | null | undefined): string {
  if (!entityId) return '';
  const lower = entityId.toLowerCase();
  if (EMOJI_BY_ENTITY[lower]) return EMOJI_BY_ENTITY[lower];
  // Cactus variants cactus-1..cactus-7
  if (lower.startsWith('cactus-')) return '🌵';
  return '';
}

// ────────── color palette ──────────
//
// Per-kill-type color + bold tag for the in-game `say` line. Rust CE
// renders Unity Rich Text in console-sourced messages; we lean on
// `<color=#hex>` and `<b>` so each kill-type pops differently.

const SAY_COLOR_BY_KILLER_TYPE: Record<
  'Player' | 'Npc' | 'Entity' | 'Natural',
  string
> = {
  Player: '#FF4444',  // PvP — bright red
  Npc: '#FF8C00',     // PvE NPC — dark orange
  Entity: '#C0392B',  // PvE Entity (trap, vehicle, fire) — muted red
  Natural: '#7F8C8D', // Natural causes — gray
};

const SAY_GLYPH_BY_KILLER_TYPE: Record<
  'Player' | 'Npc' | 'Entity' | 'Natural',
  string
> = {
  Player: '⚔',
  Npc: '☠',
  Entity: '⚡',
  Natural: '💀',
};

// ────────── Discord embed (killfeed channel) ──────────
//
// Color palette mirrors `SAY_COLOR_BY_KILLER_TYPE` so the embed and the
// in-game `say` line are visually consistent. Discord embeds take a
// 24-bit integer color; we convert the hex string accordingly.

const EMBED_COLOR_BY_KILLER_TYPE: Record<
  'Player' | 'Npc' | 'Entity' | 'Natural',
  number
> = {
  Player: 0xff4444,
  Npc: 0xff8c00,
  Entity: 0xc0392b,
  Natural: 0x7f8c8d,
};

/**
 * Verbs used in the "Action" field of the killfeed embed. They avoid
 * repeating the literal "killed by" four times so each kill-type reads
 * distinctly:
 *   - Player  → "killed by"
 *   - Npc     → "slain by a"
 *   - Entity  → "destroyed by a"
 *   - Natural → "succumbed to"
 */
const ACTION_VERB_BY_KILLER_TYPE: Record<
  'Player' | 'Npc' | 'Entity' | 'Natural',
  string
> = {
  Player: 'killed by',
  Npc: 'slain by a',
  Entity: 'destroyed by a',
  Natural: 'succumbed to',
};

function renderField(c: ClassifiedParticipant): string {
  if (c.discordId) return `${c.ign}\n<@${c.discordId}>`;
  return c.ign;
}

/**
 * Render a player field for the embed. If KD stats are available
 * (PvP kills only) we append `K/D: <ratio>` on a second line so the
 * score is visible without cluttering the main line.
 */
function renderFieldWithStats(
  c: ClassifiedParticipant,
  kd: string | null | undefined,
): string {
  const base = renderField(c);
  if (!kd) return base;
  return `${base}\nK/D: ${kd}`;
}

// renderPlayer is the inline form (used by formatKillLine, which is
// kept around as a debug / fallback / pre-embed API). The embed form
// uses renderField above because Discord inline fields render newlines
// as line breaks inside the column.
function renderPlayer(c: ClassifiedParticipant): string {
  if (c.discordId) return `${c.ign} (<@${c.discordId}>)`;
  return c.ign;
}

function bucket(t: ClassifiedParticipant['type']):
  | 'Player'
  | 'Npc'
  | 'Entity'
  | 'Natural' {
  if (t === 'Player' || t === 'Npc' || t === 'Entity' || t === 'Natural') {
    return t;
  }
  return 'Entity';
}

/**
 * Build the Discord embed for the #killfeed webhook.
 *
 * Shape (3 inline fields, matching the channel's compact card layout):
 *
 *   ☠ Kill
 *   ────────────────────────────────────
 *   ⚔ Killer    💀 Victim    📜 Action
 *   Bob         Alice        killed by
 *   <@u-bob>    <@u-alice>
 *   ────────────────────────────────────
 *   Server: example-server · 2026-07-09 17:46:24
 *
 * - The embed `color` is set per kill-type so PvP pops red, PvE NPC
 *   orange, PvE entity muted red, and natural deaths gray — matching
 *   the in-game `say` color (see SAY_COLOR_BY_KILLER_TYPE).
 * - The `timestamp` lets Discord render a localized "Today 17:46" in
 *   the footer automatically; we also keep an explicit "Server: …"
 *   fragment in the footer text because Discord trims the footer when
 *   a timestamp is set.
 */
export function formatKillEmbed(args: {
  victim: ClassifiedParticipant;
  killer: ClassifiedParticipant;
  serverId: string;
  /** Optional human-readable server label (e.g. "example server"). When set,
   *  it appears in the embed title so the source server is visible
   *  at a glance even in busy channels. Falls back to `serverId`. */
  serverLabel?: string | null;
  killedAt: number;
  /** Optional PvP-only K/D ratio for the victim (one decimal string). */
  victimKd?: string | null;
  /** Optional PvP-only K/D ratio for the killer (one decimal string). */
  killerKd?: string | null;
  greed?: boolean;
}): {
  title: string;
  color: number;
  fields: Array<{ name: string; value: string; inline: true }>;
  footer: { text: string };
  timestamp: string;
} {
  const greed=Boolean(args.greed);
  const bucketKiller = bucket(args.killer.type);
  const bucketVictim = bucket(args.victim.type);
  // If victim is non-Player (e.g. an NPC dies) we still render a card
  // but the verb becomes "destroyed by" and the killer label changes.
  const actionVerb = ACTION_VERB_BY_KILLER_TYPE[bucketKiller];

  // The title carries the server identity so the channel reader knows
  // which game this kill happened on without expanding the embed.
  // Use the human label if the listener passed it; otherwise fall
  // back to the raw identifier (e.g. "example-server") — same string either
  // way, just slightly nicer when the label exists.
  const serverTag = args.serverLabel || args.serverId;
  const title = `☠ ${serverTag} · ${greed?'Greed':'Kill'}`;

  return {
    title,
    color: greed?0xaa66ff:EMBED_COLOR_BY_KILLER_TYPE[bucketKiller],
    fields: [
      {
        name: '⚔ Killer',
        value: greed?'Greed':renderFieldWithStats(args.killer, args.killerKd ?? null),
        inline: true,
      },
      {
        name: '💀 Victim',
        value: renderFieldWithStats(args.victim, args.victimKd ?? null),
        inline: true,
      },
      {
        name: '📜 Action',
        value: greed?'was consumed by their greed':actionVerb,
        inline: true,
      },
    ],
    footer: { text: `Server: ${args.serverId}` },
    timestamp: new Date(args.killedAt).toISOString(),
  };
}

function killerTypeBucket(t: ClassifiedParticipant['type']):
  | 'Player'
  | 'Npc'
  | 'Entity'
  | 'Natural' {
  return bucket(t);
}

/**
 * Verb between victim and killer in the in-game `say` line.
 *
 *   - Player (PvP):     "down"    → "Alice down Bob"
 *   - Npc:              "downed by" → "Alice downed by boar"
 *   - Entity:           "eliminated by" → "Alice eliminated by teslacoil"
 *   - Natural:          "eliminated by" → "Alice eliminated by thirst"
 *
 * The verb is wrapped in spaces on both sides by formatSayLine so the
 * output reads naturally in chat. "down" / "downed by" / "eliminated by"
 * are chosen because they're short, slang-natural for the player base,
 * and don't match the gameserver's kill-event phrasing pattern (which
 * used to trigger a JSON-envelope echo into #console-receiver).
 */
const SAY_VERB_BY_KILLER_TYPE: Record<
  'Player' | 'Npc' | 'Entity' | 'Natural',
  string
> = {
  Player: 'down',
  Npc: 'downed by',
  Entity: 'eliminated by',
  Natural: 'eliminated by',
};

/**
 * Format a kill for the game server's `say` command.
 *
 * The output is wrapped in Unity Rich Text so the console renders it
 * with three distinct colors per token:
 *   - victim name (e.g. "Alice")   in red
 *   - the verb ("down", "downed by", "eliminated by") in white
 *   - killer target (e.g. "Bob", "boar") in blue
 *
 * For PvP kills (killer.type === 'Player') the K/D ratio is appended
 * in parentheses next to each participant's name when stats are
 * available: `Alice (0.5) down Bob (2.5)`. Players with no row in
 * `player_stats` (very first kill/death observed) show no KD so we
 * don't display "0.0" while the stats haven't been recorded yet.
 *
 * The KD itself uses a fourth, neutral color (gray, #AAAAAA) so it
 * reads as metadata rather than competing with the victim's red or
 * the killer's blue. That makes scanning a long feed easier — the
 * eye groups red+victim and blue+killer, with gray floating as the
 * score tag.
 *
 *   - PvP (with KD):       <color=#FF4444><b>Alice</b></color> <color=#AAAAAA><b>(0.5)</b></color> <color=#FFFFFF><b>down</b></color> <color=#4A9EFF><b>Bob</b></color> <color=#AAAAAA><b>(2.5)</b></color>
 *   - PvE NPC:             <color=#FF4444><b>Alice</b></color> <color=#FFFFFF><b>downed by</b></color> <color=#4A9EFF><b>boar</b></color>
 *   - PvE Ent:             <color=#FF4444><b>Alice</b></color> <color=#FFFFFF><b>eliminated by</b></color> <color=#4A9EFF><b>teslacoil</b></color>
 *   - PvE Nat:             <color=#FF4444><b>Alice</b></color> <color=#FFFFFF><b>eliminated by</b></color> <color=#4A9EFF><b>thirst</b></color>
 */
export function formatSayLine(args: {
  victim: ClassifiedParticipant;
  killer: ClassifiedParticipant;
  /** Optional PvP-only K/D ratio for the victim (one decimal string). */
  victimKd?: string | null;
  /** Optional PvP-only K/D ratio for the killer (one decimal string). */
  killerKd?: string | null;
  greed?: boolean;
}): string {
  const v = args.victim.ign;
  if(args.greed)return `<color=#AA66FF><b>☠ ${v}</b></color> <color=#FFFFFF><b>was consumed by their greed</b></color>`;
  const bucketKiller = killerTypeBucket(args.killer.type);
  const glyph = SAY_GLYPH_BY_KILLER_TYPE[bucketKiller];
  const verb = SAY_VERB_BY_KILLER_TYPE[bucketKiller];

  let target: string;
  if (bucketKiller === 'Player') {
    target = args.killer.ign;
  } else {
    // Npc / Entity / Natural — all use the entityId or ign as the
    // "by what" target.
    target = args.killer.entityId ?? args.killer.ign;
  }

  // Four colors total, with the KD as a fourth, neutral token:
  //   - victim + glyph : red  (#FF4444)
  //   - verb           : white (#FFFFFF)
  //   - killer target  : blue (#4A9EFF)
  //   - KD suffix      : gray (#AAAAAA)
  const red = '#FF4444';
  const white = '#FFFFFF';
  const blue = '#4A9EFF';
  const gray = '#AAAAAA';

  const vLabel = renderLabelWithKd(`${glyph} ${v}`, args.victimKd, red, gray);
  const tLabel = renderLabelWithKd(target, args.killerKd, blue, gray);

  return (
    `${vLabel} ` +
    `<color=${white}><b>${verb}</b></color> ` +
    `${tLabel}`
  );
}

/**
 * Render a player name, optionally followed by a KD suffix in a
 * separate color token. When KD is null/empty the suffix is dropped
 * entirely so the line stays tight for non-PvP kills or first-time
 * stats.
 */
function renderLabelWithKd(
  name: string,
  kd: string | null | undefined,
  nameColor: string,
  kdColor: string,
): string {
  const namePart = `<color=${nameColor}><b>${name}</b></color>`;
  if (!kd) return namePart;
  return `${namePart} <color=${kdColor}><b>(${kd})</b></color>`;
}

/**
 * Format a kill for the Discord #killfeed webhook.
 * Includes emojis (Discord renders them) and @mentions when linked.
 *
 * Output (one line; the listener prepends nothing — the webhook
 * username `${serverId} killfeed` already carries the server):
 *   - PvP:     "☠ Alice (@alice#1234) killed by Bob (@bob#5678)"
 *   - PvE NPC: "☠ Alice killed by 🐻 bear"
 *   - PvE Ent: "☠ Alice killed by ⚡ teslacoil"
 *   - PvE Nat: "☠ Alice died of thirst 💧"
 */
export function formatKillLine(args: {
  victim: ClassifiedParticipant;
  killer: ClassifiedParticipant;
}): string {
  const v = renderPlayer(args.victim);
  if (args.killer.type === 'Player') {
    const k = renderPlayer(args.killer);
    return `☠ ${v} killed by ${k}`;
  }
  if (args.killer.type === 'Npc' || args.killer.type === 'Entity') {
    const emoji = emojiByEntity(args.killer.entityId);
    const name = args.killer.entityId ?? args.killer.ign;
    return `☠ ${v} killed by ${emoji} ${name}`.trimEnd();
  }
  // Natural
  const emoji = emojiByEntity(args.killer.entityId);
  const cause = args.killer.entityId ?? args.killer.ign;
  return `☠ ${v} died of ${cause} ${emoji}`.trimEnd();
}
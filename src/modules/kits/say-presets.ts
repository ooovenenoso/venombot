/**
 * Predefined `say` templates that ship with the kits module.
 *
 * The Discord TextInput hands the modal submit value back to us as a
 * standard JS string. Emoji codepoints are passed through faithfully
 * as UTF-16 surrogate pairs. The bot string-substitutes placeholders
 * and emits the message via rce.js's sendCommand over the websocket;
 * rce.js relays it as a JSON string which Rust's RCON accepts as
 * UTF-8. There is no encoding mismatch on our side.
 *
 * These presets are emoji-free by design. Operators who want
 * emojis are free to embed them in the modal's free-form
 * `say_templates` field, e.g. `OK` or `gift`. Some Rust console
 * server builds discard / mangle 4-byte UTF-8 sequences
 * (Emoji present in supplementary planes) when rendering chat, so the
 * presets avoid them to keep these safe across all hosted providers
 * (G-Portal, Nitrado, and self-host).
 *
 * Each preset's `value` is what gets pasted into the modal's
 * `say_templates` field as a single string. The placeholder
 * convention used by the trigger renderer is documented inline.
 *
 * Placeholders the trigger substitutes:
 *
 *   {player}            In-game IGN of the player who fired the
 *                       quickchat. Rendered as a coloured mention so the
 *                       player sees the line even when many events fire
 *                       in the same second.
 *   {kit}               The `kit_name` registered on the rule.
 *   {cooldown_min}      Total cooldown in minutes.
 *   {remaining}         Minutes left until the player can redeem
 *                       again. Rounded up.
 *   {remaining_min}     Same as {remaining} (alias).
 *
 * Rust in-game rich text tags recognised by rce.js / Facepunch:
 *
 *   <color=NAME>...</color>   tint the text. The common NAME
 *                              values are white, red, green,
 *                              yellow, blue, magenta, cyan, gray,
 *                              orange, purple, lime, aqua — but
 *                              any hex code (#rrggbb) works too.
 *   <b>...</b>                bold.
 *   <i>...</i>                italic.
 *   <size=N>...</size>        N is 8-32; default for player chat is
 *                              ~14.
 */
export type SayPresetId =
  | 'success-green'
  | 'success-bold'
  | 'cooldown-yellow'
  | 'cooldown-red'
  | 'compact'
  | 'minimal'
  | 'pure-text'
  | 'announce-team';

export type SayPreset = {
  id: SayPresetId;
  /** Human label shown in the slash-command autocomplete. */
  label: string;
  /** One-line description shown in the same autocomplete. */
  description: string;
  /**
   * Two-line string for the modal's `say_templates`. Splits at
   * the first newline into `(line1 = on_redeem, line2 =
   * on_cooldown)` by `splitSayTemplates` in form.ts.
   */
  sayTemplates: string;
};

export const SAY_PRESETS: readonly SayPreset[] = [
  {
    id: 'success-green',
    label: 'green mention (default)',
    description: 'Default coloured hit (mentions the player in green)',
    sayTemplates:
      '<color=green>{player}</color> <b>received</b> <color=yellow>{kit}</color>.' +
      '\n' +
      '<color=red><b>{player}</b></color>, <color=yellow>{kit}</color> is on cooldown for <b>{remaining}m</b>.',
  },
  {
    id: 'success-bold',
    label: 'bold announce',
    description: 'Loud bold/green success, yellow cooldown',
    sayTemplates:
      '<color=green><b>{player}</b></color> got <color=yellow><b>{kit}</b></color>.' +
      '\n' +
      '<color=yellow><b>Cooldown.</b></color> Next one in <color=white>{remaining}m</color>.',
  },
  {
    id: 'cooldown-yellow',
    label: 'yellow cooldown (quiet)',
    description: 'Quiet style for spammy kits',
    sayTemplates:
      '<color=green>{player}</color>, <color=yellow>{kit}</color> ok.' +
      '\n' +
      '<color=yellow>Wait {remaining}m.</color>',
  },
  {
    id: 'cooldown-red',
    label: 'red cooldown (strict)',
    description: 'Stricter tone — explicit wait message',
    sayTemplates:
      '<color=green>Done. {player} got {kit}.</color>' +
      '\n' +
      '<color=red><b>Cooldown active.</b></color> Try again in <b>{remaining}m</b>.',
  },
  {
    id: 'compact',
    label: 'compact one-liner',
    description: 'One short line, no cooldown prefix (uses fallback)',
    sayTemplates: '<color=green>{player}</color> -> <color=yellow>{kit}</color>',
  },
  {
    id: 'minimal',
    label: 'minimal (no tags)',
    description: 'Plain text, no colour, lets the gameserver default style it',
    sayTemplates: '{player}, here is your {kit}.',
  },
  {
    id: 'pure-text',
    label: 'pure text (no emoji)',
    description: 'Safe baseline - no emoji, only Rust rich-text tags',
    sayTemplates:
      '<color=green>{player}</color> received <color=yellow>{kit}</color>.' +
      '\n' +
      '<color=red>Already redeemed.</color> Try again in <b>{remaining}m</b>.',
  },
  {
    id: 'announce-team',
    label: 'announce to team',
    description: 'Acknowledgement + clear cooldown; longer-form',
    sayTemplates:
      '<color=lime><b>{player}</b></color>, your <color=lime>{kit}</color> is on the way. ' +
      'It arrives in your belt the next time the loot crate syncs.' +
      '\n' +
      '<color=orange>You already redeemed this kit.</color> ' +
      'Next window opens in <b>{remaining}m</b>.',
  },
];

export const SAY_PRESET_BY_ID: Readonly<Record<SayPresetId, SayPreset>> =
  SAY_PRESETS.reduce(
    (acc, preset) => {
      acc[preset.id] = preset;
      return acc;
    },
    {} as Record<SayPresetId, SayPreset>,
  );

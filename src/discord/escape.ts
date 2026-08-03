/**
 * String-escaping helpers for outbound RCON commands.
 *
 * `escapeQuotes(str)` replaces any internal double-quote with `\"`
 * per Rust CE convention, so it can safely sit inside a
 * `<color=…>size…</color>` string passed to `say`.
 *
 * Stripped-down copy of the private helpers that live inside
 * `modules/broadcast/scheduler.ts` and
 * `modules/killfeed/listener.ts`. New callers should depend on
 * this module instead of redefining their own.
 */
export function escapeQuotes(s: string): string {
  // Escape only ASCII double quotes. Backslashes are left alone
  // (the gameserver doesn't use them as escapes).
  return s.replace(/"/g, '\\"');
}

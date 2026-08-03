import { serverIdSchema } from './validation.js';

export type ParsedSenderMessage = { serverId: string; command: string };

const SERVER_ID_REGEX = /^[A-Za-z0-9_-]{3,32}$/;

export function parseSenderMessage(content: string): ParsedSenderMessage | null {
  const trimmed = content.trim();
  if (!trimmed) return null;

  // Strip optional angle-bracket or square-bracket wrapper around the identifier
  // so users can type either `example server say hola`, `<example server> say hola`, or `[example server] say hola`.
  let stripped = trimmed;
  if ((stripped.startsWith('<') && stripped.includes('>')) || (stripped.startsWith('[') && stripped.includes(']'))) {
    const open = stripped[0];
    const close = open === '<' ? '>' : ']';
    const end = stripped.indexOf(close);
    if (end > 1) {
      stripped = stripped.slice(1, end) + stripped.slice(end + 1);
    }
  }

  const space = stripped.indexOf(' ');
  if (space < 1) return null;
  const id = stripped.slice(0, space);
  const command = stripped.slice(space + 1).trim();
  if (!command) return null;
  if (!SERVER_ID_REGEX.test(id)) return null;
  // Normalize to lowercase since server identifiers are stored lowercase in SQLite
  // (user may type `example server` or `[example server]` and we want both to resolve).
  return { serverId: id.toLowerCase(), command };
}
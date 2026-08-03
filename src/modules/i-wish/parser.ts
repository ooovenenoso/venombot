export function parseWishNote(content:string):string|null{const first=content.split(/\\n|\n/)[0].trim(),m=first.match(/^i\s+wish\s+(.+)$/i);return m?.[1].trim()||null}

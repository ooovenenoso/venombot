const SEP = ':';

export function buildIdentifier(guildId: string, serverId: string): string {
  if (!guildId || !serverId) throw new Error('buildIdentifier: empty part');
  if (guildId.includes(SEP) || serverId.includes(SEP)) {
    throw new Error(`buildIdentifier: parts cannot contain "${SEP}"`);
  }
  return `${guildId}${SEP}${serverId}`;
}

export function parseIdentifier(id: string): [string, string] {
  const idx = id.indexOf(SEP);
  if (idx < 1 || idx === id.length - 1 || id.indexOf(SEP, idx + 1) >= 0) {
    throw new Error(`parseIdentifier: invalid shape "${id}"`);
  }
  return [id.slice(0, idx), id.slice(idx + 1)];
}

export function serverIdFromIdentifier(id: string): string {
  return parseIdentifier(id)[1];
}

export function guildIdFromIdentifier(id: string): string {
  return parseIdentifier(id)[0];
}
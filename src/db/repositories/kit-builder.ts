import { getDatabase } from '../connection.js';

export type BuilderKit = { id: number; guildId: string; serverId: string; name: string };
const mapKit = (row: any): BuilderKit => ({
  id: row.id,
  guildId: row.guild_id,
  serverId: row.server_id,
  name: row.name,
});

export function ensureBuilderKit(guildId: string, serverId: string, name: string): BuilderKit {
  getDatabase()
    .prepare('INSERT OR IGNORE INTO kit_builder_kits(guild_id,server_id,name) VALUES(?,?,?)')
    .run(guildId, serverId, name);
  return getBuilderKit(guildId, serverId, name)!;
}

export function getBuilderKit(guildId: string, serverId: string, name: string): BuilderKit | null {
  const row = getDatabase()
    .prepare('SELECT * FROM kit_builder_kits WHERE guild_id=? AND server_id=? AND name=? COLLATE NOCASE')
    .get(guildId, serverId, name);
  return row ? mapKit(row) : null;
}

export function listBuilderKits(guildId: string, serverId?: string): BuilderKit[] {
  const rows = serverId
    ? getDatabase()
        .prepare('SELECT * FROM kit_builder_kits WHERE guild_id=? AND server_id=? ORDER BY name COLLATE NOCASE')
        .all(guildId, serverId)
    : getDatabase()
        .prepare('SELECT * FROM kit_builder_kits WHERE guild_id=? ORDER BY server_id,name COLLATE NOCASE')
        .all(guildId);
  return rows.map(mapKit);
}

export function addBuilderItem(input: {
  guildId: string;
  serverId: string;
  kitName: string;
  shortname: string;
  amount: number;
  condition: number;
  container: 'Main' | 'Belt' | 'Wear';
}): number {
  const kit = ensureBuilderKit(input.guildId, input.serverId, input.kitName);
  return getDatabase()
    .prepare('INSERT INTO kit_builder_items(kit_id,shortname,amount,condition,container) VALUES(?,?,?,?,?)')
    .run(kit.id, input.shortname, input.amount, input.condition, input.container).lastInsertRowid as number;
}

export function renameBuilderKit(guildId: string, serverId: string, oldName: string, newName: string): boolean {
  return (
    getDatabase()
      .prepare("UPDATE kit_builder_kits SET name=?,updated_at=datetime('now') WHERE guild_id=? AND server_id=? AND name=? COLLATE NOCASE")
      .run(newName, guildId, serverId, oldName).changes > 0
  );
}

export function deleteBuilderKit(guildId: string, serverId: string, name: string): boolean {
  return (
    getDatabase()
      .prepare('DELETE FROM kit_builder_kits WHERE guild_id=? AND server_id=? AND name=? COLLATE NOCASE')
      .run(guildId, serverId, name).changes > 0
  );
}

export function addBuilderGroup(guildId: string, serverId: string, kitName: string, group: string): void {
  const kit = ensureBuilderKit(guildId, serverId, kitName);
  getDatabase().prepare('INSERT OR IGNORE INTO kit_builder_groups(kit_id,name) VALUES(?,?)').run(kit.id, group);
}

export function removeBuilderGroup(guildId: string, serverId: string, kitName: string, group: string): void {
  const kit = getBuilderKit(guildId, serverId, kitName);
  if (kit) getDatabase().prepare('DELETE FROM kit_builder_groups WHERE kit_id=? AND name=?').run(kit.id, group);
}

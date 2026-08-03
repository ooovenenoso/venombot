import { getDatabase } from '../connection.js';

export type RoleKind = 'owner' | 'admin' | 'operator';
export type RoleRow = { guildId: string; kind: RoleKind; roleId: string };

export function addRole(guildId: string, kind: RoleKind, roleId: string): void {
  getDatabase()
    .prepare(
      'INSERT OR IGNORE INTO roles (guild_id, kind, role_id) VALUES (?, ?, ?)',
    )
    .run(guildId, kind, roleId);
}

export function removeRole(
  guildId: string,
  kind: RoleKind,
  roleId: string,
): boolean {
  return (
    getDatabase()
      .prepare('DELETE FROM roles WHERE guild_id=? AND kind=? AND role_id=?')
      .run(guildId, kind, roleId).changes > 0
  );
}

export function listRoles(guildId: string): RoleRow[] {
  return (
    getDatabase().prepare('SELECT * FROM roles WHERE guild_id=?').all(guildId) as any[]
  ).map((r) => ({
    guildId: r.guild_id,
    kind: r.kind as RoleKind,
    roleId: r.role_id,
  }));
}

export function listRolesByKind(guildId: string, kind: RoleKind): RoleRow[] {
  return listRoles(guildId).filter((r) => r.kind === kind);
}
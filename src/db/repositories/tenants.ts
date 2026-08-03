import { getDatabase } from '../connection.js';

export type TenantRow = {
  guildId: string;
  displayName: string;
  createdAt: string;
  updatedAt: string;
};

export function upsertTenant(guildId: string, displayName: string): void {
  getDatabase()
    .prepare(
      `
      INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET
        display_name=excluded.display_name, updated_at=datetime('now')
    `,
    )
    .run(guildId, displayName);
}

export function getTenant(guildId: string): TenantRow | null {
  const r = getDatabase()
    .prepare('SELECT * FROM tenants WHERE guild_id=?')
    .get(guildId) as any;
  if (!r) return null;
  return {
    guildId: r.guild_id,
    displayName: r.display_name,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}
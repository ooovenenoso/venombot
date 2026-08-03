import { describe, it, beforeEach, expect } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import { initDatabase, closeDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { addRole, removeRole, listRoles, listRolesByKind } from '~/db/repositories/roles.js';

const TEST_DB = '/tmp/rb-roles-test.sqlite';
const GUILD = '123456789012345678';

describe('roles repo', () => {
  beforeEach(() => {
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    closeDatabase();
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'Test');
  });

  it('addRole + listRoles returns the role', () => {
    addRole(GUILD, 'admin', '111');
    expect(listRoles(GUILD)).toEqual([{ guildId: GUILD, kind: 'admin', roleId: '111' }]);
  });

  it('addRole is idempotent (PRIMARY KEY constraint)', () => {
    addRole(GUILD, 'admin', '111');
    addRole(GUILD, 'admin', '111');
    expect(listRoles(GUILD)).toHaveLength(1);
  });

  it('listRolesByKind filters', () => {
    addRole(GUILD, 'admin', '111');
    addRole(GUILD, 'operator', '222');
    expect(listRolesByKind(GUILD, 'admin').map((r: any) => r.roleId)).toEqual(['111']);
    expect(listRolesByKind(GUILD, 'operator').map((r: any) => r.roleId)).toEqual(['222']);
  });

  it('removeRole removes by (guild, kind, role_id)', () => {
    addRole(GUILD, 'admin', '111');
    expect(removeRole(GUILD, 'admin', '111')).toBe(true);
    expect(listRoles(GUILD)).toHaveLength(0);
  });
});
import { describe, it, beforeEach, expect } from 'vitest';
import { unlinkSync, existsSync } from 'node:fs';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import {
  recordAudit,
  listAudit,
  pruneAudit,
  listAuditActions,
  type RecordAuditInput,
} from '~/db/repositories/audit.js';

const TEST_DB = '/tmp/rb-audit-test.sqlite';
const GUILD = '123456789012345678';
const GUILD2 = '123456789012345679';
const USER = '987654321098765432';

const baseInput = (over: Partial<RecordAuditInput> = {}): RecordAuditInput => ({
  guildId: GUILD,
  actorId: USER,
  actorTag: 'tester#0001',
  action: 'test.action',
  target: 'thing',
  details: 'some details',
  ...over,
});

describe('audit repo', () => {
  beforeEach(() => {
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    closeDatabase();
    const db = initDatabase(TEST_DB);
    runMigrations(db);
    db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD, 'G1');
    db.prepare('INSERT INTO tenants (guild_id, display_name) VALUES (?, ?)').run(GUILD2, 'G2');
  });

  it('recordAudit inserts and returns the row with id and ts', () => {
    const r = recordAudit(baseInput());
    expect(r.id).toBeGreaterThan(0);
    expect(r.guildId).toBe(GUILD);
    expect(r.actorId).toBe(USER);
    expect(r.actorTag).toBe('tester#0001');
    expect(r.action).toBe('test.action');
    expect(r.target).toBe('thing');
    expect(r.details).toBe('some details');
    expect(r.ts).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it('recordAudit allows null target and details', () => {
    const r = recordAudit(baseInput({ target: undefined, details: undefined }));
    expect(r.target).toBeNull();
    expect(r.details).toBeNull();
  });

  it('listAudit returns all rows for the guild, newest first', () => {
    recordAudit(baseInput({ action: 'a.first' }));
    recordAudit(baseInput({ action: 'a.second' }));
    recordAudit(baseInput({ action: 'a.third' }));
    const { rows, total } = listAudit(GUILD);
    expect(total).toBe(3);
    expect(rows[0].action).toBe('a.third');
    expect(rows[2].action).toBe('a.first');
  });

  it('listAudit paginates with stable pageSize', () => {
    for (let i = 0; i < 25; i++) {
      recordAudit(baseInput({ action: `bulk.${i.toString().padStart(2, '0')}` }));
    }
    const p1 = listAudit(GUILD, { page: 1, pageSize: 10 });
    const p2 = listAudit(GUILD, { page: 2, pageSize: 10 });
    const p3 = listAudit(GUILD, { page: 3, pageSize: 10 });
    expect(p1.rows).toHaveLength(10);
    expect(p2.rows).toHaveLength(10);
    expect(p3.rows).toHaveLength(5);
    expect(p1.hasMore).toBe(true);
    expect(p2.hasMore).toBe(true);
    expect(p3.hasMore).toBe(false);
    // No overlap between pages
    const ids = new Set([...p1.rows, ...p2.rows, ...p3.rows].map((r) => r.id));
    expect(ids.size).toBe(25);
  });

  it('listAudit filters by actor', () => {
    recordAudit(baseInput({ actorId: '1', actorTag: 'one' }));
    recordAudit(baseInput({ actorId: '2', actorTag: 'two' }));
    recordAudit(baseInput({ actorId: '1', actorTag: 'one' }));
    const { rows, total } = listAudit(GUILD, { actorId: '1' });
    expect(total).toBe(2);
    expect(rows.every((r) => r.actorId === '1')).toBe(true);
  });

  it('listAudit filters by exact action', () => {
    recordAudit(baseInput({ action: 'server.add' }));
    recordAudit(baseInput({ action: 'server.remove' }));
    recordAudit(baseInput({ action: 'server.add' }));
    const { rows, total } = listAudit(GUILD, { action: 'server.add' });
    expect(total).toBe(2);
    expect(rows.every((r) => r.action === 'server.add')).toBe(true);
  });

  it('listAudit filters by action prefix', () => {
    recordAudit(baseInput({ action: 'server.add' }));
    recordAudit(baseInput({ action: 'server.remove' }));
    recordAudit(baseInput({ action: 'admin.roles.set' }));
    const { rows, total } = listAudit(GUILD, { actionPrefix: 'server' });
    expect(total).toBe(2);
    expect(rows.every((r) => r.action.startsWith('server'))).toBe(true);
  });

  it('listAudit does NOT cross guilds', () => {
    recordAudit(baseInput({ guildId: GUILD, action: 'in.G1' }));
    recordAudit(baseInput({ guildId: GUILD2, action: 'in.G2' }));
    const { total, rows } = listAudit(GUILD);
    expect(total).toBe(1);
    expect(rows[0].action).toBe('in.G1');
  });

  it('listAudit clamps pageSize to [1, 50]', () => {
    for (let i = 0; i < 60; i++) recordAudit(baseInput({ action: `x.${i}` }));
    const p = listAudit(GUILD, { pageSize: 9999 });
    expect(p.pageSize).toBe(50);
    expect(p.rows).toHaveLength(50);
  });

  it('pruneAudit removes rows older than N days', () => {
    recordAudit(baseInput({ action: 'recent' }));
    // Force a row with an old timestamp directly.
    getDatabase()
      .prepare(
        `INSERT INTO audit_log (guild_id, actor_id, actor_tag, action, target, details, ts)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now', '-10 days'))`,
      )
      .run(GUILD, USER, 'tester#0001', 'ancient', null, null);
    const removed = pruneAudit(GUILD, 5);
    expect(removed).toBe(1);
    const { rows } = listAudit(GUILD);
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe('recent');
  });

  it('listAuditActions returns distinct action names', () => {
    recordAudit(baseInput({ action: 'a' }));
    recordAudit(baseInput({ action: 'b' }));
    recordAudit(baseInput({ action: 'a' }));
    const actions = listAuditActions(GUILD);
    expect(actions).toEqual(['a', 'b']);
  });
});

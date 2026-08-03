import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

let db: Database.Database | null = null;

export function initDatabase(path?: string): Database.Database {
  if (db) return db;
  const target = resolve(path ?? process.env.DB_PATH ?? './data/rustbridge.sqlite');
  mkdirSync(dirname(target), { recursive: true });
  db = new Database(target);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}

export function getDatabase(): Database.Database {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  return db;
}

export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
  }
}

export function __resetDatabaseForTests(): void {
  if (db) {
    try { db.close(); } catch {}
    db = null;
  }
}
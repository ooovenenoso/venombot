import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, getDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';

const TEST_DB = '/tmp/rb-agentsupport-migration-test.sqlite';

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
});

afterEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
});

describe('AgentSupport per-guild Stripe migration', () => {
  it('adds the per-guild Stripe columns to a database created without them', () => {
    const db = initDatabase(TEST_DB);
    // Bootstrap a minimal "legacy" schema: agentsupport_config without the new columns.
    db.exec(`
      CREATE TABLE agentsupport_config (
        guild_id TEXT NOT NULL,
        server_id TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        model TEXT NOT NULL DEFAULT 'MiniMax-M3',
        currency TEXT NOT NULL DEFAULT 'USD',
        stripe_account TEXT,
        chaos_mode INTEGER NOT NULL DEFAULT 0,
        allow_target_teleport INTEGER NOT NULL DEFAULT 0,
        max_commands INTEGER NOT NULL DEFAULT 10,
        max_item_amount INTEGER NOT NULL DEFAULT 1000,
        max_entities INTEGER NOT NULL DEFAULT 3,
        max_proposal_minutes INTEGER NOT NULL DEFAULT 30,
        conversation_window_minutes INTEGER NOT NULL DEFAULT 30,
        base_fee_cents INTEGER NOT NULL DEFAULT 50,
        message_fee_cents INTEGER NOT NULL DEFAULT 50,
        require_player_online INTEGER NOT NULL DEFAULT 1,
        block_explosives INTEGER NOT NULL DEFAULT 1,
        block_raid INTEGER NOT NULL DEFAULT 1,
        stripe_enabled INTEGER NOT NULL DEFAULT 0,
        updated_by TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(guild_id, server_id)
      );
      CREATE TABLE agentsupport_proposals (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, guild_id TEXT NOT NULL, server_id TEXT NOT NULL,
        user_id TEXT NOT NULL, ign TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending_payment',
        delivery_mode TEXT NOT NULL DEFAULT 'mixed', subtotal_cents INTEGER NOT NULL DEFAULT 0,
        fees_cents INTEGER NOT NULL DEFAULT 0, tax_cents INTEGER NOT NULL DEFAULT 0,
        discount_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'USD', summary TEXT NOT NULL DEFAULT '', kit_name TEXT,
        item_lines_json TEXT NOT NULL DEFAULT '[]', entity_lines_json TEXT NOT NULL DEFAULT '[]',
        model TEXT, model_response_json TEXT, stripe_payment_intent_id TEXT,
        stripe_checkout_session_id TEXT, stripe_checkout_url TEXT, stripe_status TEXT,
        stripe_account_label TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TEXT NOT NULL,
        paid_at TEXT, fulfilled_at TEXT, cancelled_at TEXT
      );
      INSERT INTO agentsupport_proposals(id,session_id,guild_id,server_id,user_id,ign,expires_at)
      VALUES('legacy-proposal','legacy-session','g1','s1','u1','Alice','2099-01-01T00:00:00.000Z');
    `);
    // Verify the columns are missing.
    const beforeCols = (db.prepare(`PRAGMA table_info(agentsupport_config)`).all() as Array<{ name: string }>)
      .map((c) => c.name);
    expect(beforeCols).not.toContain('stripe_secret_key');
    expect(beforeCols).not.toContain('stripe_publishable_key');
    expect(beforeCols).not.toContain('stripe_webhook_secret');
    expect(beforeCols).not.toContain('stripe_success_url');
    expect(beforeCols).not.toContain('stripe_cancel_url');
    expect(beforeCols).not.toContain('stripe_account_label');
    expect(beforeCols).not.toContain('stripe_verified_at');
    expect(beforeCols).not.toContain('stripe_verified_account');

    // Apply migrations; the ALTER TABLE block should add the columns.
    runMigrations(db);
    const afterCols = (db.prepare(`PRAGMA table_info(agentsupport_config)`).all() as Array<{ name: string }>)
      .map((c) => c.name);
    expect(afterCols).toContain('stripe_secret_key');
    expect(afterCols).toContain('stripe_publishable_key');
    expect(afterCols).toContain('stripe_webhook_secret');
    expect(afterCols).toContain('stripe_success_url');
    expect(afterCols).toContain('stripe_cancel_url');
    expect(afterCols).toContain('stripe_account_label');
    expect(afterCols).toContain('stripe_verified_at');
    expect(afterCols).toContain('stripe_verified_account');
    expect(afterCols).toContain('payment_mode');
    expect(afterCols).toContain('credits_per_usd');

    const proposalCols = (db.prepare(`PRAGMA table_info(agentsupport_proposals)`).all() as Array<{ name: string }>)
      .map((c) => c.name);
    expect(proposalCols).toContain('payment_method');
    expect(proposalCols).toContain('credits_total');
    expect(proposalCols).toContain('economy_ledger_id');

    db.prepare(`INSERT INTO agentsupport_config(guild_id, server_id) VALUES(?, ?)`).run('economy-guild', 'economy-server');
    // After Phase 9 the migration also converts any pre-existing
    // payment_mode='stripe' rows to 'economy' (Stripe was removed from
    // AgentSupport). The 'legacy-proposal' inserted above (line ~62) had a
    // default payment_method='stripe' from the initial schema; the
    // migration's post-ALTER UPDATE statement upgrades it to 'economy'.
    runMigrations(db);
    const defaults = db.prepare(`SELECT payment_mode, credits_per_usd FROM agentsupport_config WHERE guild_id=? AND server_id=?`)
      .get('economy-guild', 'economy-server') as { payment_mode: string; credits_per_usd: number };
    expect(defaults).toEqual({ payment_mode: 'economy', credits_per_usd: 100 });
    const legacyProposal = db.prepare(`SELECT payment_method, credits_total, economy_ledger_id FROM agentsupport_proposals WHERE id=?`)
      .get('legacy-proposal') as { payment_method: string; credits_total: number | null; economy_ledger_id: number | null };
    expect(legacyProposal).toEqual({ payment_method: 'economy', credits_total: null, economy_ledger_id: null });

    // Re-running migrations must be idempotent.
    runMigrations(db);
    expect(() => db.prepare(`PRAGMA table_info(agentsupport_config)`).all()).not.toThrow();
  });

  it('preserves the existing Stripe credentials across migrations', () => {
    const db = initDatabase(TEST_DB);
    db.exec(`
      CREATE TABLE agentsupport_config (
        guild_id TEXT NOT NULL,
        server_id TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        model TEXT NOT NULL DEFAULT 'MiniMax-M3',
        currency TEXT NOT NULL DEFAULT 'USD',
        stripe_account TEXT,
        chaos_mode INTEGER NOT NULL DEFAULT 0,
        allow_target_teleport INTEGER NOT NULL DEFAULT 0,
        max_commands INTEGER NOT NULL DEFAULT 10,
        max_item_amount INTEGER NOT NULL DEFAULT 1000,
        max_entities INTEGER NOT NULL DEFAULT 3,
        max_proposal_minutes INTEGER NOT NULL DEFAULT 30,
        conversation_window_minutes INTEGER NOT NULL DEFAULT 30,
        base_fee_cents INTEGER NOT NULL DEFAULT 50,
        message_fee_cents INTEGER NOT NULL DEFAULT 50,
        require_player_online INTEGER NOT NULL DEFAULT 1,
        block_explosives INTEGER NOT NULL DEFAULT 1,
        block_raid INTEGER NOT NULL DEFAULT 1,
        stripe_enabled INTEGER NOT NULL DEFAULT 0,
        updated_by TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(guild_id, server_id)
      );
    `);
    db.prepare(`INSERT INTO agentsupport_config(guild_id, server_id, currency) VALUES(?, ?, ?)`).run('g1', 's1', 'USD');
    runMigrations(db);
    // Row should still be there with its currency.
    const row = db.prepare(`SELECT currency, stripe_secret_key FROM agentsupport_config WHERE guild_id=? AND server_id=?`).get('g1', 's1') as any;
    expect(row).toBeTruthy();
    expect(row.currency).toBe('USD');
    expect(row.stripe_secret_key).toBeNull();
  });
});
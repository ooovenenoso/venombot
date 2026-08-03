import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { existsSync, unlinkSync } from 'node:fs';

const TEST_DB = '/tmp/rb-venom-billing-migration-test.sqlite';

afterEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
});

describe('VenomBot billing migration from Phase 1 schema', () => {
  it('adds billing columns to an existing venom_subscriptions table idempotently', () => {
    const db = initDatabase(TEST_DB);
    db.exec(`
      CREATE TABLE tenants(guild_id TEXT PRIMARY KEY,display_name TEXT NOT NULL,created_at TEXT,updated_at TEXT);
      CREATE TABLE venom_subscriptions(
        guild_id TEXT PRIMARY KEY,
        membership_status TEXT NOT NULL DEFAULT 'pending',
        billing_required INTEGER NOT NULL DEFAULT 1,
        unlimited_slots INTEGER NOT NULL DEFAULT 0,
        paid_quantity INTEGER NOT NULL DEFAULT 0,
        desired_quantity INTEGER,
        stripe_customer_id TEXT UNIQUE,
        stripe_subscription_id TEXT UNIQUE,
        stripe_subscription_item_id TEXT UNIQUE,
        stripe_price_id TEXT,
        stripe_status TEXT,
        current_period_start TEXT,
        current_period_end TEXT,
        trial_ends_at TEXT,
        grace_ends_at TEXT,
        cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
        cancelled_at TEXT,
        created_at TEXT,
        updated_at TEXT
      );
      CREATE TABLE venom_billing_events(
        stripe_event_id TEXT PRIMARY KEY,
        guild_id TEXT,
        event_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'received',
        payload_redacted TEXT NOT NULL DEFAULT '{}',
        error TEXT,
        received_at TEXT,
        processed_at TEXT
      );
    `);
    runMigrations(db);
    runMigrations(db);
    const columns = (db.prepare('PRAGMA table_info(venom_subscriptions)').all() as Array<{ name: string }>).map((row) => row.name);
    expect(columns).toEqual(expect.arrayContaining([
      'stripe_checkout_session_id', 'stripe_checkout_url', 'customer_email',
      'pending_quantity_effective_at', 'last_synced_at', 'last_error',
      'platform_override_status', 'platform_override_reason', 'platform_override_by', 'platform_override_at',
    ]));
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='venom_platform_config'").get()).toBeTruthy();
    const platformColumns = (db.prepare('PRAGMA table_info(venom_platform_config)').all() as Array<{ name: string }>).map((row) => row.name);
    expect(platformColumns).toContain('stripe_portal_configuration_id');
    const eventColumns = (db.prepare('PRAGMA table_info(venom_billing_events)').all() as Array<{ name: string }>).map((row) => row.name);
    expect(eventColumns).toEqual(expect.arrayContaining([
      'event_created', 'livemode', 'object_id', 'attempt_count', 'last_attempt_at', 'next_retry_at',
    ]));
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='venom_endpoint_claims'").get()).toBeTruthy();
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='venom_control_centers'").get()).toBeTruthy();
    const onboardingColumns = (db.prepare('PRAGMA table_info(venom_onboarding_sessions)').all() as Array<{ name: string }>).map((row) => row.name);
    expect(onboardingColumns).toEqual(expect.arrayContaining([
      'server_id', 'endpoint_fingerprint', 'verified_host', 'verified_port',
      'server_identity_json', 'stripe_checkout_session_id', 'failure_code', 'token_version',
    ]));
  });
});

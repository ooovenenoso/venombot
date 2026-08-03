import type Database from 'better-sqlite3';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tenants (
  guild_id      TEXT PRIMARY KEY,
  display_name  TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS servers (
  id            TEXT NOT NULL,
  guild_id      TEXT NOT NULL,
  label         TEXT NOT NULL,
  host          TEXT NOT NULL,
  port          INTEGER NOT NULL,
  password      TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (id, guild_id),
  FOREIGN KEY (guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_servers_guild ON servers(guild_id);

CREATE TABLE IF NOT EXISTS roles (
  guild_id      TEXT NOT NULL,
  kind          TEXT NOT NULL,
  role_id       TEXT NOT NULL,
  PRIMARY KEY (guild_id, kind, role_id),
  FOREIGN KEY (guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS channels (
  guild_id            TEXT PRIMARY KEY,
  category_id         TEXT NOT NULL,
  admin_hub_id        TEXT NOT NULL,
  console_recv_id     TEXT NOT NULL,
  console_send_id     TEXT NOT NULL,
  audit_webhook_id    TEXT NOT NULL,
  audit_webhook_url   TEXT NOT NULL,
  console_webhook_id  TEXT NOT NULL,
  console_webhook_url TEXT NOT NULL,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
);

-- Persistent audit trail of every meaningful action the bot takes on
-- behalf of a user. Distinct from the Discord webhook-based audit channel:
-- this table is queryable, paginated, and survives beyond Discord's
-- message retention / rate limits. The webhook still posts a human-readable
-- line; this table stores the structured record.
CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  actor_id    TEXT NOT NULL,
  actor_tag   TEXT NOT NULL,
  action      TEXT NOT NULL,
  target      TEXT,
  details     TEXT,
  ts          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_guild_ts ON audit_log(guild_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(guild_id, actor_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(guild_id, action, ts DESC);

-- Per-server mapping of Discord user <-> in-game identity.
-- A user can link one (discord, server) pair at a time. Re-linking the
-- same discord to a different ign on the same server overwrites the row.
-- Cross-server is allowed: a user can be linked to "PlayerA" on example-server and
-- "PlayerB" on a different server. Uniqueness is (guild_id, server_id, ign)
-- so two discord users cannot claim the same in-game name on the same server
-- without an explicit unlink first.
CREATE TABLE IF NOT EXISTS linked_accounts (
  guild_id         TEXT NOT NULL,
  server_id        TEXT NOT NULL,
  discord_id       TEXT NOT NULL,
  discord_tag      TEXT NOT NULL,
  ingame_name      TEXT NOT NULL,
  platform         TEXT NOT NULL CHECK (platform IN ('ps', 'xbox')),
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, server_id, discord_id),
  UNIQUE (guild_id, server_id, ingame_name),
  FOREIGN KEY (guild_id, server_id)
    REFERENCES servers(guild_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_linked_ingame
  ON linked_accounts(guild_id, server_id, ingame_name);
CREATE INDEX IF NOT EXISTS idx_linked_discord
  ON linked_accounts(guild_id, discord_id);

-- Persistent log of every kill event. The killfeed module writes one
-- row per PlayerKill event BEFORE any pvp/pve filter is applied, so
-- the table holds the full history and stats/queries never lose data
-- if a server's filter config changes later.
CREATE TABLE IF NOT EXISTS killfeed (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id            TEXT NOT NULL,
  server_id           TEXT NOT NULL,
  killed_at           INTEGER NOT NULL,                  -- unix ms
  victim_ign          TEXT NOT NULL,
  victim_type         TEXT NOT NULL,                     -- Player|Npc|Entity|Natural
  victim_id           TEXT,                              -- canonical entity id, NULL when Player
  victim_discord_id   TEXT,                              -- join with linked_accounts if any
  victim_discord_tag  TEXT,
  killer_ign          TEXT NOT NULL,
  killer_type         TEXT NOT NULL,
  killer_id           TEXT,
  killer_discord_id   TEXT,
  killer_discord_tag  TEXT,
  FOREIGN KEY (guild_id, server_id)
    REFERENCES servers(guild_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_killfeed_guild_time ON killfeed(guild_id, killed_at);
CREATE INDEX IF NOT EXISTS idx_killfeed_victim     ON killfeed(guild_id, server_id, victim_ign, killed_at);
CREATE INDEX IF NOT EXISTS idx_killfeed_killer     ON killfeed(guild_id, server_id, killer_ign, killed_at);
CREATE INDEX IF NOT EXISTS idx_killfeed_victim_dc  ON killfeed(guild_id, victim_discord_id)  WHERE victim_discord_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_killfeed_killer_dc  ON killfeed(guild_id, killer_discord_id)  WHERE killer_discord_id IS NOT NULL;

-- Per-server killfeed opt-in + filter config. The 4 boolean flags
-- decide which kill categories trigger the forward to the game server
-- (the SAY command) and the Discord receiver line. The DB row is
-- always written regardless of flags (see comment on killfeed table).
CREATE TABLE IF NOT EXISTS killfeed_optin (
  guild_id     TEXT NOT NULL,
  server_id    TEXT NOT NULL,
  enabled      INTEGER NOT NULL DEFAULT 1,            -- 0|1 master switch
  pvp          INTEGER NOT NULL DEFAULT 1,            -- Player-killed-by-Player
  pve_npc      INTEGER NOT NULL DEFAULT 0,            -- bear/boar/wolf/bradley/scientist etc
  pve_entity   INTEGER NOT NULL DEFAULT 0,            -- traps/vehicles/structures
  pve_natural  INTEGER NOT NULL DEFAULT 0,            -- thirst/hunger/cold/fall/drown/radiation
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, server_id),
  FOREIGN KEY (guild_id, server_id)
    REFERENCES servers(guild_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS player_stats (
  -- A player's kill/death tally keyed by server + steam id (preferred)
  -- or server + ign (fallback when the gameserver doesn't expose a
  -- steam id). One row per (server, player-key) pair. K/D ratio is
  -- recomputed by the killfeed listener every time the count changes.
  --
  -- The FK references servers(id, guild_id) (the composite PK) so the
  -- cascade on server delete clears the stats for that guild too.
  guild_id      TEXT NOT NULL,
  server_id     TEXT NOT NULL,
  player_key    TEXT NOT NULL,    -- '<steamId>' or '<ign>'
  player_kind   TEXT NOT NULL,    -- 'steam' or 'ign'
  ign           TEXT NOT NULL,    -- last-known display name
  kills         INTEGER NOT NULL DEFAULT 0,
  deaths        INTEGER NOT NULL DEFAULT 0,
  -- kd_ratio is stored so reads are O(1); recomputed as
  -- kills / max(deaths, 1) on every update. The +1 prevents division
  -- by zero for brand-new players and gives "1.0" for "1 kill, 0 deaths".
  kd_ratio      REAL NOT NULL DEFAULT 0.0,
  last_seen_at  INTEGER NOT NULL,
  PRIMARY KEY (server_id, player_key),
  FOREIGN KEY (server_id, guild_id)
    REFERENCES servers(id, guild_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_player_stats_server_ign
  ON player_stats(server_id, ign);
`;

export function runMigrations(db: Database.Database): void {
  db.exec(SCHEMA);

  // Idempotent column drops for schema features removed in later releases.
  // SQLite has no `DROP COLUMN IF EXISTS`, so we probe pragma_table_info first.
  const hasColumn = (table: string, col: string): boolean => {
    const cols = db
      .prepare(`PRAGMA table_info(${table})`)
      .all() as Array<{ name: string }>;
    return cols.some((c) => c.name === col);
  };

  // Idempotent table check. sqlite_master has a name column; we look
  // for the table name there. Avoids running CREATE TABLE twice on
  // re-bootstraps.
  const hasTable = (name: string): boolean => {
    const rows = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`)
      .all(name) as Array<{ name: string }>;
    return rows.length > 0;
  };

  // is_default was a "default server" marker that ended up unused. Drop it.
  if (hasColumn('servers', 'is_default')) {
    // Recreate the table without is_default to preserve data.
    db.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN TRANSACTION;
      CREATE TABLE servers_new (
        id            TEXT NOT NULL,
        guild_id      TEXT NOT NULL,
        label         TEXT NOT NULL,
        host          TEXT NOT NULL,
        port          INTEGER NOT NULL,
        password      TEXT NOT NULL,
        created_at    TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (id, guild_id),
        FOREIGN KEY (guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
      );
      INSERT INTO servers_new
        (id, guild_id, label, host, port, password, created_at, updated_at)
      SELECT id, guild_id, label, host, port, password, created_at, updated_at
          FROM servers;
      DROP TABLE servers;
      ALTER TABLE servers_new RENAME TO servers;
      CREATE INDEX IF NOT EXISTS idx_servers_guild ON servers(guild_id);
      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
  }

  // Mute flag: when set on a server, RCE events from that server are
  // suppressed at the receiver (no webhook post). Manual /control and
  // /send commands are NOT blocked — muted only affects the push
  // pipeline, not operator-driven actions. Additive migration; safe
  // to run on every boot.
  if (!hasColumn('servers', 'muted')) {
    db.exec(
      `ALTER TABLE servers ADD COLUMN muted INTEGER NOT NULL DEFAULT 0`,
    );
  }

  // Last-known-state pin: persists the most recent ServerInfo snapshot
  // so /admin status can show "last seen 24/100 players 3h ago" even
  // when the server is currently disconnected. Updated reactively by
  // the rce-event bridge on ServerInfoUpdated / PlayerListUpdated.
  // JSON is small (<2KB typical) so the column is just TEXT; `at` is
  // ms epoch for cheap range queries.
  if (!hasColumn('servers', 'last_status_json')) {
    db.exec(`ALTER TABLE servers ADD COLUMN last_status_json TEXT`);
  }
  if (!hasColumn('servers', 'last_status_at')) {
    db.exec(`ALTER TABLE servers ADD COLUMN last_status_at INTEGER`);
  }

  // ────────── killfeed dedicated channel ──────────
  // The killfeed module now has its own Discord channel + webhook inside
  // the VenomBot category (next to admin-hub / console-receiver /
  // console-sender). The webhook receives the enriched kill lines
  // instead of routing them through the console-receiver webhook.
  //
  // All three columns are nullable: guilds created before this
  // migration have a row but the new columns are NULL until the
  // boot-time `ensureKillfeedLayout()` patch fills them in.
  if (!hasColumn('channels', 'killfeed_channel_id')) {
    db.exec(`ALTER TABLE channels ADD COLUMN killfeed_channel_id TEXT`);
  }
  if (!hasColumn('channels', 'killfeed_webhook_id')) {
    db.exec(`ALTER TABLE channels ADD COLUMN killfeed_webhook_id TEXT`);
  }
  if (!hasColumn('channels', 'killfeed_webhook_url')) {
    db.exec(`ALTER TABLE channels ADD COLUMN killfeed_webhook_url TEXT`);
  }

  // ────────── broadcast schedules ──────────
  // A broadcast is a recurring in-game `say` message that the bot
  // dispatches on a fixed interval (in minutes). Each row is scoped
  // to (guild, server) and is dispatched by the scheduler loop in
  // the broadcast module. Discord-side the only way to create/edit
  // these is the /admin broadcast subcommands (authz enforces admin
  // role).
  //
  // Schema notes:
  //   - id is the rowid; used as the select-menu value (stringified)
  //     in /admin broadcast edit/remove.
  //   - server_id is the bare identifier (no FK) because the
  //     `servers` PK is composite (id, guild_id); we always look up
  //     by (guild_id, server_id) anyway.
  //   - enabled is INTEGER (0/1) for cross-DB clarity (sqlite stores
  //     booleans this way under the hood too).
  //   - last_sent_at is ms epoch so the scheduler can do `now -
  //     last_sent_at >= interval_min * 60_000` cheaply without
  //     parsing iso8601 strings.
  if (!hasTable('broadcasts')) {
    db.exec(`
      CREATE TABLE broadcasts (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id       TEXT NOT NULL,
        server_id      TEXT NOT NULL,
        message        TEXT NOT NULL,
        interval_min   INTEGER NOT NULL CHECK (interval_min > 0),
        enabled        INTEGER NOT NULL DEFAULT 1,
        created_by     TEXT NOT NULL,
        created_at     TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
        last_sent_at   INTEGER,
        FOREIGN KEY (guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
      );

      CREATE INDEX idx_broadcasts_active
        ON broadcasts (guild_id, server_id, enabled)
        WHERE enabled = 1;

      CREATE INDEX idx_broadcasts_guild
        ON broadcasts (guild_id);
    `);
  }

  // ────────── scheduled commands (cron-like) ──────────
  // A scheduled_command is a recurring RCON command (anything: `say`,
  // `global.say`, `server.save`, `entity.spawn`, etc) the bot
  // dispatches on a fixed interval. Each row is owned by a
  // (guild, server) pair; admins schedule them via the /timer
  // subcommands (authz: admin).
  //
  // Schema is the same shape as broadcasts except `command_text`
  // replaces `message` — the payload here is a raw RCON command
  // (without any "say " prefix), so the scheduler treats it as
  // opaque and sends it verbatim through the command-queue (which
  // inherits the gameserver 3500ms rate limit just like say-queue
  // does for `say`).
  //
  // We keep this in a separate table from `broadcasts` because the
  // UX/audit meaning is different (administrative command vs public
  // broadcast) and querying one or the other is faster without
  // filtering on a `kind` column.
  if (!hasTable('scheduled_commands')) {
    db.exec(`
      CREATE TABLE scheduled_commands (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id       TEXT NOT NULL,
        server_id      TEXT NOT NULL,
        command_text   TEXT NOT NULL,
        interval_min   INTEGER NOT NULL CHECK (interval_min > 0),
        enabled        INTEGER NOT NULL DEFAULT 1,
        created_by     TEXT NOT NULL,
        created_at     TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
        last_sent_at   INTEGER,
        FOREIGN KEY (guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
      );

      CREATE INDEX idx_scheduled_commands_active
        ON scheduled_commands (guild_id, server_id, enabled)
        WHERE enabled = 1;

      CREATE INDEX idx_scheduled_commands_guild
        ON scheduled_commands (guild_id);
    `);
  }

  // ────────── kits (quickchat → kit givetoplayer) ──────────
  //
  // The admin defines 0..N `kits_rules` per (guild, server). Each
  // rule pairs one quickchat enum (e.g. NEED_Food, COMBAT_Retreat)
  // with a `kit givetoplayer <kit_name> <player>` invocation.
  // When the player emits that quickchat in-game, the kits module
  // consumes the RCEEvent.QuickChat and, if cooldown allows and the
  // account is linked, fires the command.
  //
  // kits_redemptions records every delivery so cooldowns work even
  // across restarts. Indexed (rule_id, steam_id, redeemed_at DESC)
  // so the cooldown check is one row read.
  if (!hasTable('kits_rules')) {
    db.exec(`
      CREATE TABLE kits_rules (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id          TEXT NOT NULL,
        server_id         TEXT NOT NULL,
        kit_name          TEXT NOT NULL,
        trigger_quickchat TEXT NOT NULL,
        cooldown_min      INTEGER NOT NULL CHECK (cooldown_min > 0),
        requires_link     INTEGER NOT NULL DEFAULT 1,
        enabled           INTEGER NOT NULL DEFAULT 1,
        on_redeem_say     TEXT,
        on_cooldown_say   TEXT,
        notice_channel    TEXT NOT NULL DEFAULT 'LOCAL'
                           CHECK (notice_channel IN ('TEAM','SERVER','LOCAL')),
        created_by        TEXT NOT NULL,
        created_at        TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (guild_id, server_id, trigger_quickchat)
      );

      CREATE INDEX idx_kits_rules_active
        ON kits_rules (guild_id, server_id, enabled)
        WHERE enabled = 1;
    `);
  }

  if (!hasTable('kits_redemptions')) {
    db.exec(`
      CREATE TABLE kits_redemptions (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        rule_id      INTEGER NOT NULL,
        guild_id     TEXT NOT NULL,
        server_id    TEXT NOT NULL,
        player_name  TEXT NOT NULL,
        redeemed_at  INTEGER NOT NULL,
        FOREIGN KEY (rule_id) REFERENCES kits_rules(id) ON DELETE CASCADE
      );

      CREATE INDEX idx_kits_redemptions_cooldown
        ON kits_redemptions (rule_id, player_name, redeemed_at DESC);
    `);
  }

  if (!hasTable('game_mode_arenas')) {
    db.exec(`
      CREATE TABLE game_modes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        server_id TEXT NOT NULL,
        name TEXT NOT NULL,
        mode TEXT NOT NULL CHECK(mode IN ('FFA','TDM')),
        kit_name TEXT NOT NULL,
        score_limit INTEGER NOT NULL CHECK(score_limit > 0),
        enabled INTEGER NOT NULL DEFAULT 0,
        spawn_a TEXT,
        spawn_b TEXT,
        arena_id INTEGER,
        join_quickchat TEXT NOT NULL DEFAULT 'NEED_Wood',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT(datetime('now')),
        updated_at TEXT NOT NULL DEFAULT(datetime('now')),
        UNIQUE(guild_id, server_id, name)
      );
    `);
  }

  // Game mode v2: reusable arenas and concurrent lobbies. Existing v1 rows
  // retain inline spawn_a/spawn_b until an arena is attached.
  const gameColumns = db.prepare('PRAGMA table_info(game_modes)').all() as Array<{ name: string }>;
  const gameColumnNames = new Set(gameColumns.map((column) => column.name));
  if (!gameColumnNames.has('arena_id')) db.exec('ALTER TABLE game_modes ADD COLUMN arena_id INTEGER');
  if (!gameColumnNames.has('join_quickchat')) {
    db.exec("ALTER TABLE game_modes ADD COLUMN join_quickchat TEXT NOT NULL DEFAULT 'NEED_Wood'");
  }
  db.exec(`
    DROP INDEX IF EXISTS idx_game_modes_one_enabled;
    DROP INDEX IF EXISTS idx_game_modes_join_quickchat_enabled;
  `);
  const lobbyColumns = db.prepare('PRAGMA table_info(game_modes)').all() as Array<{ name: string }>;
  const lobbyColumnNames = new Set(lobbyColumns.map((column) => column.name));
  if (!lobbyColumnNames.has('lobby_open')) {
    db.exec("ALTER TABLE game_modes ADD COLUMN lobby_open INTEGER NOT NULL DEFAULT 0");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS game_mode_arenas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      server_id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      map_url TEXT,
      UNIQUE(guild_id, server_id, name)
    );
    CREATE TABLE IF NOT EXISTS game_mode_spawns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      arena_id INTEGER NOT NULL,
      team TEXT NOT NULL CHECK(team IN ('A','B')),
      coordinates TEXT NOT NULL,
      ordinal INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      FOREIGN KEY(arena_id) REFERENCES game_mode_arenas(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_game_mode_spawns_arena
      ON game_mode_spawns(arena_id, team, ordinal, id);
  `);
  const arenaColumns = db.prepare('PRAGMA table_info(game_mode_arenas)').all() as Array<{ name: string }>;
  const arenaColumnNames = new Set(arenaColumns.map((column) => column.name));
  if (!arenaColumnNames.has('map_url')) {
    db.exec('ALTER TABLE game_mode_arenas ADD COLUMN map_url TEXT');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS game_mode_forums (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT(datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS game_mode_forum_posts (
      game_id INTEGER PRIMARY KEY,
      thread_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT(datetime('now')),
      FOREIGN KEY(game_id) REFERENCES game_modes(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS kit_builder_kits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      server_id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      updated_at TEXT NOT NULL DEFAULT(datetime('now')),
      UNIQUE(guild_id, server_id, name)
    );
    CREATE TABLE IF NOT EXISTS kit_builder_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kit_id INTEGER NOT NULL,
      shortname TEXT NOT NULL,
      amount INTEGER NOT NULL,
      condition REAL NOT NULL,
      container TEXT NOT NULL CHECK(container IN ('Main','Belt','Wear')),
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      FOREIGN KEY(kit_id) REFERENCES kit_builder_kits(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS kit_builder_groups (
      kit_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      PRIMARY KEY(kit_id, name),
      FOREIGN KEY(kit_id) REFERENCES kit_builder_kits(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_kit_builder_kits_scope
      ON kit_builder_kits(guild_id, server_id, name);

    CREATE TABLE IF NOT EXISTS economy_config (
      guild_id TEXT NOT NULL, server_id TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
      currency_name TEXT NOT NULL DEFAULT 'Credits', reward_player_kill INTEGER NOT NULL DEFAULT 100,
      daily_earning_cap INTEGER NOT NULL DEFAULT 1000, repeat_victim_cooldown_min INTEGER NOT NULL DEFAULT 30,
      linked_account_required INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY(guild_id,server_id)
    );
    CREATE TABLE IF NOT EXISTS economy_wallets (
      guild_id TEXT NOT NULL, server_id TEXT NOT NULL, discord_id TEXT NOT NULL, ingame_name TEXT NOT NULL,
      balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0), lifetime_earned INTEGER NOT NULL DEFAULT 0,
      lifetime_spent INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT(datetime('now')),
      PRIMARY KEY(guild_id,server_id,discord_id)
    );
    CREATE TABLE IF NOT EXISTS economy_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, server_id TEXT NOT NULL,
      discord_id TEXT NOT NULL, ingame_name TEXT NOT NULL, amount INTEGER NOT NULL,
      balance_before INTEGER NOT NULL, balance_after INTEGER NOT NULL, entry_type TEXT NOT NULL,
      reason TEXT NOT NULL, reference_type TEXT, reference_id TEXT, actor_discord_id TEXT,
      idempotency_key TEXT NOT NULL UNIQUE, metadata_json TEXT, created_at TEXT NOT NULL DEFAULT(datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_economy_ledger_user ON economy_ledger(guild_id,server_id,discord_id,created_at);
    CREATE TABLE IF NOT EXISTS economy_kill_receipts (
      fingerprint TEXT PRIMARY KEY, guild_id TEXT NOT NULL, server_id TEXT NOT NULL,
      killer_name TEXT, victim_name TEXT, reward INTEGER NOT NULL DEFAULT 0,
      decision TEXT NOT NULL, reason TEXT, created_at TEXT NOT NULL DEFAULT(datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS economy_kill_pairs (
      guild_id TEXT NOT NULL, server_id TEXT NOT NULL, killer_name TEXT NOT NULL, victim_name TEXT NOT NULL,
      last_reward_at INTEGER NOT NULL, PRIMARY KEY(guild_id,server_id,killer_name,victim_name)
    );
    CREATE TABLE IF NOT EXISTS shop_config (
      guild_id TEXT NOT NULL, server_id TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
      currency_name TEXT NOT NULL DEFAULT 'Credits', PRIMARY KEY(guild_id,server_id)
    );
    CREATE TABLE IF NOT EXISTS shop_products (
      id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, server_id TEXT NOT NULL,
      sku TEXT NOT NULL, name TEXT NOT NULL, description TEXT, product_type TEXT NOT NULL CHECK(product_type IN ('item','kit','entity')),
      price INTEGER NOT NULL CHECK(price>=0), enabled INTEGER NOT NULL DEFAULT 1,
      stock_mode TEXT NOT NULL DEFAULT 'unlimited' CHECK(stock_mode IN ('unlimited','finite')),
      stock_quantity INTEGER, stock_reserved INTEGER NOT NULL DEFAULT 0,
      max_per_order INTEGER NOT NULL DEFAULT 1, cooldown_min INTEGER NOT NULL DEFAULT 0,
      delivery_mode TEXT NOT NULL DEFAULT 'online_only' CHECK(delivery_mode IN ('online_only','claim')),
      payload_json TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT(datetime('now')),
      updated_at TEXT NOT NULL DEFAULT(datetime('now')), UNIQUE(guild_id,server_id,sku)
    );
    CREATE TABLE IF NOT EXISTS wish_config (
      guild_id TEXT NOT NULL,server_id TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,cooldown_days INTEGER NOT NULL DEFAULT 7,
      max_commands INTEGER NOT NULL DEFAULT 10,max_item_amount INTEGER NOT NULL DEFAULT 1000,max_entities INTEGER NOT NULL DEFAULT 3,
      allow_target_teleport INTEGER NOT NULL DEFAULT 0,chaos_mode INTEGER NOT NULL DEFAULT 0,model TEXT NOT NULL DEFAULT 'MiniMax-M3',
      updated_by TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(guild_id,server_id)
    );
    CREATE TABLE IF NOT EXISTS wish_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,guild_id TEXT NOT NULL,server_id TEXT NOT NULL,player TEXT NOT NULL,player_norm TEXT NOT NULL,
      note_content TEXT NOT NULL,request_text TEXT NOT NULL,note_hash TEXT NOT NULL,decision TEXT NOT NULL DEFAULT 'received',reason TEXT,
      model TEXT,model_response_json TEXT,command_count INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'received',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,approved_at TEXT,completed_at TEXT,UNIQUE(guild_id,server_id,player_norm,note_hash)
    );
    CREATE TABLE IF NOT EXISTS wish_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,wish_id INTEGER NOT NULL REFERENCES wish_requests(id) ON DELETE CASCADE,sequence INTEGER NOT NULL,
      action_type TEXT NOT NULL,validated_payload_json TEXT NOT NULL,due_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,
      rce_response TEXT,executed_at TEXT,UNIQUE(wish_id,sequence)
    );
    CREATE INDEX IF NOT EXISTS idx_wish_actions_due ON wish_actions(status,due_at);
    CREATE TABLE IF NOT EXISTS wish_cooldowns (
      guild_id TEXT NOT NULL,server_id TEXT NOT NULL,player_norm TEXT NOT NULL,last_wish_id INTEGER,available_at TEXT NOT NULL,
      PRIMARY KEY(guild_id,server_id,player_norm)
    );
    CREATE TABLE IF NOT EXISTS wish_blocklist (
      guild_id TEXT NOT NULL,server_id TEXT NOT NULL,player_norm TEXT NOT NULL,reason TEXT NOT NULL,blocked_by TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(guild_id,server_id,player_norm)
    );

    CREATE TABLE IF NOT EXISTS wish_greed_marks (
      guild_id TEXT NOT NULL,server_id TEXT NOT NULL,player TEXT NOT NULL,player_norm TEXT NOT NULL,wish_id INTEGER,
      injured_at TEXT NOT NULL,expires_at TEXT NOT NULL,consumed_at TEXT,PRIMARY KEY(guild_id,server_id,player_norm)
    );
    CREATE INDEX IF NOT EXISTS idx_wish_greed_active ON wish_greed_marks(guild_id,server_id,player_norm,expires_at,consumed_at);
    CREATE TABLE IF NOT EXISTS agentsupport_config (
      guild_id TEXT NOT NULL,server_id TEXT NOT NULL,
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
      base_fee_cents INTEGER NOT NULL DEFAULT 13,
      message_fee_cents INTEGER NOT NULL DEFAULT 13,
      require_player_online INTEGER NOT NULL DEFAULT 1,
      block_explosives INTEGER NOT NULL DEFAULT 1,
      block_raid INTEGER NOT NULL DEFAULT 1,
      stripe_enabled INTEGER NOT NULL DEFAULT 0,
      stripe_secret_key TEXT,
      stripe_publishable_key TEXT,
      stripe_webhook_secret TEXT,
      stripe_success_url TEXT,
      stripe_cancel_url TEXT,
      stripe_account_label TEXT,
      stripe_verified_at TEXT,
      stripe_verified_account TEXT,
      payment_mode TEXT NOT NULL DEFAULT 'economy',
      credits_per_usd INTEGER NOT NULL DEFAULT 100,
      economy_min_seconds_between_payments INTEGER NOT NULL DEFAULT 30,
      economy_daily_spend_cap_credits INTEGER NOT NULL DEFAULT 5000,
      updated_by TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(guild_id,server_id)
    );
    CREATE TABLE IF NOT EXISTS agentsupport_sessions (
      id TEXT PRIMARY KEY,guild_id TEXT NOT NULL,server_id TEXT NOT NULL,
      user_id TEXT NOT NULL,ign TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'collecting',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at TEXT NOT NULL,closed_at TEXT,
      message_count INTEGER NOT NULL DEFAULT 0,
      last_message_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_agentsupport_sessions_user ON agentsupport_sessions(guild_id,user_id,state);
    CREATE INDEX IF NOT EXISTS idx_agentsupport_sessions_expires ON agentsupport_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS agentsupport_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES agentsupport_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL,content TEXT NOT NULL,
      tool_call_json TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_agentsupport_messages_session ON agentsupport_messages(session_id,id);
    CREATE TABLE IF NOT EXISTS agentsupport_proposals (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES agentsupport_sessions(id) ON DELETE CASCADE,
      guild_id TEXT NOT NULL,server_id TEXT NOT NULL,user_id TEXT NOT NULL,ign TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_payment',
      delivery_mode TEXT NOT NULL DEFAULT 'mixed',
      subtotal_cents INTEGER NOT NULL DEFAULT 0,
      fees_cents INTEGER NOT NULL DEFAULT 0,
      tax_cents INTEGER NOT NULL DEFAULT 0,
      discount_cents INTEGER NOT NULL DEFAULT 0,
      total_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      summary TEXT NOT NULL DEFAULT '',
      kit_name TEXT,
      item_lines_json TEXT NOT NULL DEFAULT '[]',
      entity_lines_json TEXT NOT NULL DEFAULT '[]',
      model TEXT,
      model_response_json TEXT,
      stripe_payment_intent_id TEXT,
      stripe_checkout_session_id TEXT,
      stripe_checkout_url TEXT,
      stripe_status TEXT,
      stripe_account_label TEXT,
      payment_method TEXT NOT NULL DEFAULT 'economy',
      credits_total INTEGER,
      economy_ledger_id INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at TEXT NOT NULL,
      paid_at TEXT,fulfilled_at TEXT,cancelled_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_agentsupport_proposals_user ON agentsupport_proposals(guild_id,user_id,status,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_agentsupport_proposals_stripe ON agentsupport_proposals(stripe_checkout_session_id);
    CREATE TABLE IF NOT EXISTS agentsupport_blocks (
      guild_id TEXT NOT NULL,user_id TEXT NOT NULL,
      reason TEXT NOT NULL,blocked_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(guild_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS agentsupport_prices (
      guild_id TEXT NOT NULL,server_id TEXT NOT NULL,shortname TEXT NOT NULL,
      unit_price_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      set_by TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(guild_id,server_id,shortname)
    );
    CREATE INDEX IF NOT EXISTS idx_agentsupport_prices_currency ON agentsupport_prices(guild_id,server_id,currency);
    CREATE TABLE IF NOT EXISTS agentsupport_entity_prices (
      guild_id TEXT NOT NULL,server_id TEXT NOT NULL,entity_shortname TEXT NOT NULL,
      unit_price_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      set_by TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(guild_id,server_id,entity_shortname)
    );
    CREATE TABLE IF NOT EXISTS agentsupport_fulfillments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      proposal_id TEXT NOT NULL,
      guild_id TEXT NOT NULL, server_id TEXT NOT NULL, user_id TEXT NOT NULL, ign TEXT NOT NULL,
      step INTEGER NOT NULL,
      action_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      rce_response TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      last_error TEXT,
      scheduled_for TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      executed_at TEXT, completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_agentsupport_fulfillments_pending ON agentsupport_fulfillments(status, scheduled_for);
    CREATE INDEX IF NOT EXISTS idx_agentsupport_fulfillments_proposal ON agentsupport_fulfillments(proposal_id, step);
    CREATE TABLE IF NOT EXISTS agentsupport_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      proposal_id TEXT, session_id TEXT,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_agentsupport_events_proposal ON agentsupport_events(proposal_id, at);

    -- Stripe webhook idempotency (Phase 9 hardening of AgentSupport
    -- legacy webhook). Mirrors venom_billing_events with PRIMARY KEY on
    -- stripe event id. Re-deliveries are detected by event id and answered
    -- with 200 idempotent without re-mutating the proposal.
    CREATE TABLE IF NOT EXISTS agentsupport_stripe_events (
      stripe_event_id TEXT PRIMARY KEY,
      source TEXT NOT NULL CHECK(source IN ('agent-support')),
      status TEXT NOT NULL CHECK(status IN ('processed','failed','ignored')),
      proposal_id TEXT,
      event_type TEXT,
      processed_at TEXT NOT NULL DEFAULT (datetime('now')),
      processing_error TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_agentsupport_stripe_events_status
      ON agentsupport_stripe_events(status, processed_at);

    -- Persistent rate limiter for AgentSupport (Phase 9 hardening). The
    -- manager's in-memory limiter was lost on restart; this table
    -- backs a rolling 8-msg/60s window per (guild_id, user_id).
    CREATE TABLE IF NOT EXISTS agentsupport_rate_gate (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      bucket_started_at TEXT NOT NULL,
      bucket_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (guild_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_agentsupport_rate_gate_age
      ON agentsupport_rate_gate(bucket_started_at);
    CREATE TABLE IF NOT EXISTS event_announcer_config (
      guild_id TEXT NOT NULL,server_id TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(guild_id,server_id)
    );
    CREATE TABLE IF NOT EXISTS event_announcer_rules (
      guild_id TEXT NOT NULL,server_id TEXT NOT NULL,event_key TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,
      color TEXT,custom_message TEXT,updated_by TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(guild_id,server_id,event_key)
    );
    CREATE TABLE IF NOT EXISTS event_announcer_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,guild_id TEXT NOT NULL,server_id TEXT NOT NULL,event_key TEXT NOT NULL,
      rce_event_name TEXT NOT NULL,status TEXT NOT NULL,message TEXT,detected_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      announced_at TEXT,dedupe_key TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_event_announcer_recent ON event_announcer_log(guild_id,server_id,event_key,detected_at DESC);

    CREATE TABLE IF NOT EXISTS prison_config (
      guild_id TEXT NOT NULL, server_id TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
      x REAL, y REAL, z REAL, radius REAL NOT NULL DEFAULT 18,
      updated_by TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY(guild_id,server_id)
    );
    CREATE TABLE IF NOT EXISTS prison_players (
      guild_id TEXT NOT NULL, server_id TEXT NOT NULL, ingame_name TEXT NOT NULL,
      added_by TEXT NOT NULL, reason TEXT, added_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY(guild_id,server_id,ingame_name COLLATE NOCASE)
    );
    CREATE INDEX IF NOT EXISTS idx_prison_players_scope ON prison_players(guild_id,server_id);
    CREATE TABLE IF NOT EXISTS prison_sentences (
      id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, server_id TEXT NOT NULL,
      ingame_name TEXT NOT NULL COLLATE NOCASE, reason TEXT NOT NULL, duration_seconds INTEGER NOT NULL,
      sentenced_by TEXT NOT NULL, started_at TEXT NOT NULL, release_at TEXT NOT NULL,
      return_x REAL NOT NULL, return_y REAL NOT NULL, return_z REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','pending_return','released','cancelled')),
      released_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_prison_active_sentence ON prison_sentences(guild_id,server_id,ingame_name) WHERE status='active';
    CREATE INDEX IF NOT EXISTS idx_prison_sentence_due ON prison_sentences(status,release_at);
    CREATE INDEX IF NOT EXISTS idx_prison_sentence_profile ON prison_sentences(guild_id,ingame_name,started_at DESC);

    CREATE TABLE IF NOT EXISTS shop_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, server_id TEXT NOT NULL,
      parent_id INTEGER, name TEXT NOT NULL, description TEXT, emoji TEXT, product_type TEXT NOT NULL DEFAULT 'mixed',
      required_role_id TEXT, sort_order INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT(datetime('now')), UNIQUE(guild_id,server_id,parent_id,name)
    );
    CREATE TABLE IF NOT EXISTS shop_product_settings (
      product_id INTEGER PRIMARY KEY, category_id INTEGER, required_role_id TEXT, cooldown_min INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS shop_runtime_config (
      guild_id TEXT NOT NULL, server_id TEXT NOT NULL, max_daily_spend INTEGER NOT NULL DEFAULT 0,
      closed_until INTEGER, close_reason TEXT, catalog_server_id TEXT,
      PRIMARY KEY(guild_id,server_id)
    );
    CREATE TABLE IF NOT EXISTS shop_panels (
      guild_id TEXT NOT NULL, server_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT NOT NULL,
      PRIMARY KEY(guild_id,server_id)
    );

    CREATE TABLE IF NOT EXISTS shop_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, order_code TEXT NOT NULL UNIQUE, guild_id TEXT NOT NULL,
      server_id TEXT NOT NULL, discord_id TEXT NOT NULL, ingame_name TEXT NOT NULL, product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL, product_type TEXT NOT NULL, quantity INTEGER NOT NULL,
      unit_price INTEGER NOT NULL, total_price INTEGER NOT NULL, status TEXT NOT NULL,
      delivery_attempts INTEGER NOT NULL DEFAULT 0, delivery_payload TEXT NOT NULL,
      rce_response TEXT, failure_reason TEXT, created_at TEXT NOT NULL DEFAULT(datetime('now')),
      confirmed_at TEXT, delivered_at TEXT, refunded_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_shop_orders_user ON shop_orders(guild_id,server_id,discord_id,created_at);

    CREATE TABLE IF NOT EXISTS player_count_channels (
      guild_id TEXT NOT NULL,
      server_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      updated_at TEXT NOT NULL DEFAULT(datetime('now')),
      PRIMARY KEY(guild_id, server_id),
      UNIQUE(channel_id)
    );
    CREATE TABLE IF NOT EXISTS lockdown_config (
      guild_id TEXT NOT NULL,
      server_id TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      notification_channel_id TEXT,
      radius_m INTEGER NOT NULL DEFAULT 20,
      duration_min INTEGER NOT NULL DEFAULT 480,
      grace_min INTEGER NOT NULL DEFAULT 10,
      warning_min INTEGER NOT NULL DEFAULT 60,
      PRIMARY KEY(guild_id, server_id)
    );
    CREATE TABLE IF NOT EXISTS lockdown_zones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      server_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      owner_ingame_name TEXT NOT NULL,
      zone_name TEXT NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL,
      z REAL NOT NULL,
      radius_m INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'registered' CHECK(state IN ('registered','grace','active','expiring','expired','disabled','error')),
      enabled INTEGER NOT NULL DEFAULT 1,
      grace_expires_at TEXT,
      activated_at TEXT,
      warning_at TEXT,
      expires_at TEXT,
      last_online_at TEXT,
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      updated_at TEXT NOT NULL DEFAULT(datetime('now')),
      UNIQUE(guild_id, server_id, team_id),
      UNIQUE(guild_id, server_id, zone_name)
    );
    CREATE INDEX IF NOT EXISTS idx_lockdown_zones_state ON lockdown_zones(state, enabled);
    CREATE TABLE IF NOT EXISTS lockdown_team_members (
      guild_id TEXT NOT NULL,
      server_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      ingame_name TEXT NOT NULL,
      online INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT(datetime('now')),
      PRIMARY KEY(guild_id, server_id, ingame_name)
    );
    CREATE INDEX IF NOT EXISTS idx_lockdown_members_team ON lockdown_team_members(guild_id, server_id, team_id, online);
    CREATE TABLE IF NOT EXISTS lockdown_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      server_id TEXT NOT NULL,
      zone_id INTEGER,
      team_id TEXT,
      event_type TEXT NOT NULL,
      actor TEXT,
      details_json TEXT,
      created_at TEXT NOT NULL DEFAULT(datetime('now'))
    );

    -- VenomBot SaaS membership and per-gameserver slot foundation.
    CREATE TABLE IF NOT EXISTS venom_subscriptions (
      guild_id TEXT PRIMARY KEY,
      membership_status TEXT NOT NULL DEFAULT 'pending'
        CHECK(membership_status IN ('pending','trialing','active','past_due','grace','suspended','cancelled','internal','banned')),
      billing_required INTEGER NOT NULL DEFAULT 1 CHECK(billing_required IN (0,1)),
      unlimited_slots INTEGER NOT NULL DEFAULT 0 CHECK(unlimited_slots IN (0,1)),
      paid_quantity INTEGER NOT NULL DEFAULT 0 CHECK(paid_quantity >= 0),
      desired_quantity INTEGER CHECK(desired_quantity IS NULL OR desired_quantity >= 0),
      stripe_customer_id TEXT UNIQUE,
      stripe_subscription_id TEXT UNIQUE,
      stripe_subscription_item_id TEXT UNIQUE,
      stripe_price_id TEXT,
      stripe_status TEXT,
      stripe_checkout_session_id TEXT,
      stripe_checkout_url TEXT,
      customer_email TEXT,
      current_period_start TEXT,
      current_period_end TEXT,
      trial_ends_at TEXT,
      grace_ends_at TEXT,
      pending_quantity_effective_at TEXT,
      last_synced_at TEXT,
      last_error TEXT,
      platform_override_status TEXT CHECK(platform_override_status IS NULL OR platform_override_status IN ('suspended','banned')),
      platform_override_reason TEXT,
      platform_override_by TEXT,
      platform_override_at TEXT,
      cancel_at_period_end INTEGER NOT NULL DEFAULT 0 CHECK(cancel_at_period_end IN (0,1)),
      cancelled_at TEXT,
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      updated_at TEXT NOT NULL DEFAULT(datetime('now')),
      FOREIGN KEY(guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_venom_subscriptions_status ON venom_subscriptions(membership_status, stripe_status);

    CREATE TABLE IF NOT EXISTS venom_server_slots (
      guild_id TEXT NOT NULL,
      server_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_verification'
        CHECK(status IN ('pending_verification','pending_payment','active','disabled','scheduled_for_removal','suspended','cancelled')),
      activated_at TEXT,
      deactivated_at TEXT,
      billing_period_end TEXT,
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      updated_at TEXT NOT NULL DEFAULT(datetime('now')),
      PRIMARY KEY(guild_id, server_id),
      FOREIGN KEY(guild_id, server_id) REFERENCES servers(guild_id, id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_venom_slots_status ON venom_server_slots(guild_id, status);

    CREATE TABLE IF NOT EXISTS venom_billing_events (
      stripe_event_id TEXT PRIMARY KEY,
      guild_id TEXT,
      event_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'received'
        CHECK(status IN ('received','processing','processed','ignored','failed')),
      payload_redacted TEXT NOT NULL DEFAULT '{}',
      event_created INTEGER,
      livemode INTEGER CHECK(livemode IS NULL OR livemode IN (0,1)),
      object_id TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      last_attempt_at TEXT,
      next_retry_at TEXT,
      error TEXT,
      received_at TEXT NOT NULL DEFAULT(datetime('now')),
      processed_at TEXT,
      FOREIGN KEY(guild_id) REFERENCES tenants(guild_id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_venom_billing_events_guild ON venom_billing_events(guild_id, received_at DESC);

    CREATE TABLE IF NOT EXISTS venom_tenant_owners (
      guild_id TEXT NOT NULL,
      discord_user_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('discord_guild_owner','billing_owner','support_admin')),
      verified_at TEXT NOT NULL DEFAULT(datetime('now')),
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      PRIMARY KEY(guild_id, discord_user_id, kind),
      FOREIGN KEY(guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS venom_onboarding_sessions (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      discord_user_id TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'created'
        CHECK(state IN ('created','guild_selected','server_verified','checkout_pending','paid','provisioning','completed','expired','cancelled','failed')),
      selected_price_id TEXT,
      requested_quantity INTEGER NOT NULL DEFAULT 1 CHECK(requested_quantity > 0),
      server_id TEXT,
      endpoint_fingerprint TEXT,
      verified_host TEXT,
      verified_port INTEGER,
      server_identity_json TEXT,
      stripe_checkout_session_id TEXT,
      failure_code TEXT,
      token_version INTEGER NOT NULL DEFAULT 1,
      signed_token_hash TEXT NOT NULL UNIQUE,
      encrypted_payload TEXT,
      expires_at TEXT NOT NULL,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      updated_at TEXT NOT NULL DEFAULT(datetime('now')),
      FOREIGN KEY(guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_venom_onboarding_active ON venom_onboarding_sessions(guild_id, discord_user_id, state, expires_at);

    CREATE TABLE IF NOT EXISTS venom_server_claims (
      guild_id TEXT NOT NULL,
      server_id TEXT NOT NULL,
      host_fingerprint TEXT NOT NULL,
      verified_at TEXT NOT NULL DEFAULT(datetime('now')),
      verified_by TEXT NOT NULL,
      support_override INTEGER NOT NULL DEFAULT 0 CHECK(support_override IN (0,1)),
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      PRIMARY KEY(guild_id, server_id),
      FOREIGN KEY(guild_id, server_id) REFERENCES servers(guild_id, id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_venom_claims_fingerprint ON venom_server_claims(host_fingerprint);

    CREATE TABLE IF NOT EXISTS venom_endpoint_claims (
      host_fingerprint TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      onboarding_session_id TEXT NOT NULL UNIQUE,
      server_id TEXT,
      normalized_host TEXT NOT NULL,
      port INTEGER NOT NULL CHECK(port BETWEEN 1 AND 65535),
      status TEXT NOT NULL DEFAULT 'provisional'
        CHECK(status IN ('provisional','active','released')),
      verified_by TEXT NOT NULL,
      identity_json TEXT,
      expires_at TEXT,
      verified_at TEXT NOT NULL DEFAULT(datetime('now')),
      updated_at TEXT NOT NULL DEFAULT(datetime('now')),
      FOREIGN KEY(guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE,
      FOREIGN KEY(onboarding_session_id) REFERENCES venom_onboarding_sessions(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_venom_endpoint_claims_guild ON venom_endpoint_claims(guild_id,status,expires_at);

    CREATE TABLE IF NOT EXISTS venom_control_centers (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      last_rendered_at TEXT NOT NULL DEFAULT(datetime('now')),
      last_error TEXT,
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      updated_at TEXT NOT NULL DEFAULT(datetime('now')),
      FOREIGN KEY(guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS venom_platform_config (
      id INTEGER PRIMARY KEY CHECK(id=1),
      stripe_account_id TEXT,
      stripe_livemode INTEGER CHECK(stripe_livemode IS NULL OR stripe_livemode IN (0,1)),
      stripe_product_id TEXT,
      stripe_price_id TEXT,
      stripe_portal_configuration_id TEXT,
      monthly_price_cents INTEGER NOT NULL DEFAULT 1500 CHECK(monthly_price_cents >= 50),
      currency TEXT NOT NULL DEFAULT 'usd',
      trial_days INTEGER NOT NULL DEFAULT 7 CHECK(trial_days >= 0),
      grace_days INTEGER NOT NULL DEFAULT 0 CHECK(grace_days >= 0),
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      updated_at TEXT NOT NULL DEFAULT(datetime('now'))
    );
    INSERT OR IGNORE INTO venom_platform_config(id) VALUES(1);

    CREATE TABLE IF NOT EXISTS venom_secret_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      server_id TEXT,
      kind TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      nonce TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      key_version INTEGER NOT NULL CHECK(key_version > 0),
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      created_at TEXT NOT NULL DEFAULT(datetime('now')),
      rotated_at TEXT,
      FOREIGN KEY(guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_venom_secret_active ON venom_secret_versions(guild_id, IFNULL(server_id,''), kind) WHERE active=1;
  `);

  // ────────── AgentSupport per-guild Stripe columns ──────────
  // The original CREATE TABLE already declared these columns for fresh
  // databases. Pre-existing databases (created by commit dcb01d6 or
  // earlier) need ALTER TABLE to add the per-guild Stripe credentials.
  // All ADD COLUMN are guarded by hasColumn() so the migration is idempotent.
  if (!hasColumn('agentsupport_config', 'stripe_secret_key')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN stripe_secret_key TEXT`);
  }
  if (!hasColumn('agentsupport_config', 'stripe_publishable_key')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN stripe_publishable_key TEXT`);
  }
  if (!hasColumn('agentsupport_config', 'stripe_webhook_secret')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN stripe_webhook_secret TEXT`);
  }
  if (!hasColumn('agentsupport_config', 'stripe_success_url')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN stripe_success_url TEXT`);
  }
  if (!hasColumn('agentsupport_config', 'stripe_cancel_url')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN stripe_cancel_url TEXT`);
  }
  if (!hasColumn('agentsupport_config', 'stripe_account_label')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN stripe_account_label TEXT`);
  }
  if (!hasColumn('agentsupport_proposals', 'stripe_account_label')) {
    db.exec(`ALTER TABLE agentsupport_proposals ADD COLUMN stripe_account_label TEXT`);
  }
  // Recover the Connect account marker for sessions created by the pre-column
  // Phase 8 build. The audit event was committed alongside the Checkout ID.
  db.exec(`
    UPDATE agentsupport_proposals AS p
       SET stripe_account_label = (
         SELECT json_extract(e.payload_json, '$.stripeAccountId')
           FROM agentsupport_events e
          WHERE e.proposal_id = p.id
            AND e.kind = 'connect_checkout_created'
          ORDER BY e.id DESC
          LIMIT 1
       )
     WHERE p.stripe_account_label IS NULL
       AND EXISTS (
         SELECT 1 FROM agentsupport_events e
          WHERE e.proposal_id = p.id
            AND e.kind = 'connect_checkout_created'
            AND json_extract(e.payload_json, '$.stripeAccountId') LIKE 'acct_%'
       )
  `);
  if (!hasColumn('agentsupport_config', 'stripe_verified_at')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN stripe_verified_at TEXT`);
  }
  if (!hasColumn('agentsupport_config', 'stripe_verified_account')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN stripe_verified_account TEXT`);
  }
  if (!hasColumn('agentsupport_config', 'payment_mode')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN payment_mode TEXT NOT NULL DEFAULT 'stripe'`);
  }
  // Phase 9: Stripe was removed from AgentSupport. Migrate any guilds that
  // were still configured as `stripe` to `economy` (their legacy proposals
  // remain untouched but cannot be refunded through the bot — they were
  // already abandoned before this change took effect).
  if (!hasColumn('agentsupport_proposals', 'payment_method')) {
    db.exec(`ALTER TABLE agentsupport_proposals ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'stripe'`);
  }
  db.exec(`UPDATE agentsupport_config SET payment_mode='economy' WHERE payment_mode='stripe'`);
  db.exec(`UPDATE agentsupport_proposals SET payment_method='economy' WHERE payment_method='stripe'`);
  if (!hasColumn('agentsupport_config', 'credits_per_usd')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN credits_per_usd INTEGER NOT NULL DEFAULT 100`);
  }
  if (!hasColumn('agentsupport_proposals', 'credits_total')) {
    db.exec(`ALTER TABLE agentsupport_proposals ADD COLUMN credits_total INTEGER`);
  }
  if (!hasColumn('agentsupport_proposals', 'economy_ledger_id')) {
    db.exec(`ALTER TABLE agentsupport_proposals ADD COLUMN economy_ledger_id INTEGER`);
  }
  // Phase 6 anti-farming: per-guild cooldown between Economy-paid proposals
  // and a daily Credits spending cap. Both 0 = disabled.
  if (!hasColumn('agentsupport_config', 'economy_min_seconds_between_payments')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN economy_min_seconds_between_payments INTEGER NOT NULL DEFAULT 30`);
  }
  if (!hasColumn('agentsupport_config', 'economy_daily_spend_cap_credits')) {
    db.exec(`ALTER TABLE agentsupport_config ADD COLUMN economy_daily_spend_cap_credits INTEGER NOT NULL DEFAULT 5000`);
  }

  // VenomBot SaaS billing columns added after the initial membership foundation.
  // CREATE TABLE IF NOT EXISTS does not alter databases created by a prior branch commit.
  const venomSubscriptionColumns: Array<[string, string]> = [
    ['stripe_checkout_session_id', 'TEXT'],
    ['stripe_checkout_url', 'TEXT'],
    ['customer_email', 'TEXT'],
    ['pending_quantity_effective_at', 'TEXT'],
    ['last_synced_at', 'TEXT'],
    ['last_error', 'TEXT'],
    ['platform_override_status', "TEXT CHECK(platform_override_status IS NULL OR platform_override_status IN ('suspended','banned'))"],
    ['platform_override_reason', 'TEXT'],
    ['platform_override_by', 'TEXT'],
    ['platform_override_at', 'TEXT'],
  ];
  for (const [column, sqlType] of venomSubscriptionColumns) {
    if (!hasColumn('venom_subscriptions', column)) {
      db.exec(`ALTER TABLE venom_subscriptions ADD COLUMN ${column} ${sqlType}`);
    }
  }
  if (!hasColumn('venom_platform_config', 'stripe_portal_configuration_id')) {
    db.exec(`ALTER TABLE venom_platform_config ADD COLUMN stripe_portal_configuration_id TEXT`);
  }
  const venomBillingEventColumns: Array<[string, string]> = [
    ['event_created', 'INTEGER'], ['livemode', 'INTEGER'], ['object_id', 'TEXT'],
    ['attempt_count', 'INTEGER NOT NULL DEFAULT 0'], ['last_attempt_at', 'TEXT'], ['next_retry_at', 'TEXT'],
  ];
  for (const [column, sqlType] of venomBillingEventColumns) {
    if (!hasColumn('venom_billing_events', column)) {
      db.exec(`ALTER TABLE venom_billing_events ADD COLUMN ${column} ${sqlType}`);
    }
  }
  const venomOnboardingColumns: Array<[string, string]> = [
    ['server_id', 'TEXT'], ['endpoint_fingerprint', 'TEXT'], ['verified_host', 'TEXT'],
    ['verified_port', 'INTEGER'], ['server_identity_json', 'TEXT'], ['stripe_checkout_session_id', 'TEXT'],
    ['failure_code', 'TEXT'], ['token_version', 'INTEGER NOT NULL DEFAULT 1'],
  ];
  for (const [column, sqlType] of venomOnboardingColumns) {
    if (!hasColumn('venom_onboarding_sessions', column)) {
      db.exec(`ALTER TABLE venom_onboarding_sessions ADD COLUMN ${column} ${sqlType}`);
    }
  }

  // ────────── Phase 8 — Stripe Connect ──────────
  // Idempotent tables for the Connect migration. Each connected account
  // belongs to one guild (the merchant operator). Application fees and
  // transfers are routed through VenomBot's platform account
  // (venom_platform_config.stripe_account_id) so VenomBot membership
  // billing is unaffected by AgentSupport commerce migrations.
  if (!hasTable('venom_connect_accounts')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS venom_connect_accounts (
        guild_id            TEXT PRIMARY KEY,
        stripe_account_id   TEXT NOT NULL UNIQUE,
        onboarding_state    TEXT NOT NULL DEFAULT 'pending'
          CHECK(onboarding_state IN ('pending','restricted','complete','disabled')),
        charges_enabled     INTEGER NOT NULL DEFAULT 0 CHECK(charges_enabled IN (0,1)),
        payouts_enabled     INTEGER NOT NULL DEFAULT 0 CHECK(payouts_enabled IN (0,1)),
        details_submitted   INTEGER NOT NULL DEFAULT 0 CHECK(details_submitted IN (0,1)),
        requirements_disabled_reason TEXT,
        default_currency    TEXT NOT NULL DEFAULT 'usd',
        country             TEXT,
        email               TEXT,
        payouts_schedule_interval TEXT,
        application_fee_bps INTEGER NOT NULL DEFAULT 1000 CHECK(application_fee_bps BETWEEN 0 AND 10000),
        created_at          TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
        last_synced_at      TEXT,
        disconnected_at     TEXT,
        disconnected_reason TEXT,
        FOREIGN KEY(guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_venom_connect_state ON venom_connect_accounts(onboarding_state, charges_enabled);
      CREATE UNIQUE INDEX IF NOT EXISTS ux_venom_connect_account ON venom_connect_accounts(stripe_account_id);
    `);
  }
  if (!hasTable('venom_connect_onboarding_links')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS venom_connect_onboarding_links (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id          TEXT NOT NULL,
        stripe_account_id TEXT NOT NULL,
        url               TEXT NOT NULL,
        expires_at        TEXT NOT NULL,
        created_at        TEXT NOT NULL DEFAULT (datetime('now')),
        consumed_at       TEXT,
        FOREIGN KEY(guild_id) REFERENCES tenants(guild_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_venom_connect_links_active
        ON venom_connect_onboarding_links(guild_id, expires_at);
    `);
  }
  if (!hasTable('venom_connect_dashboard_capabilities')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS venom_connect_dashboard_capabilities (
        nonce       TEXT PRIMARY KEY,
        guild_id    TEXT NOT NULL,
        expires_at  INTEGER NOT NULL,
        consumed_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_venom_connect_capabilities_expiry
        ON venom_connect_dashboard_capabilities(expires_at);
    `);
  }
  const capabilityForeignKeys = db.prepare(`PRAGMA foreign_key_list(venom_connect_dashboard_capabilities)`).all() as Array<{ table: string }>;
  if (capabilityForeignKeys.some((fk) => fk.table === 'tenants')) {
    db.transaction(() => {
      db.exec(`
        ALTER TABLE venom_connect_dashboard_capabilities RENAME TO venom_connect_dashboard_capabilities_legacy;
        DROP INDEX IF EXISTS idx_venom_connect_capabilities_expiry;
        CREATE TABLE venom_connect_dashboard_capabilities (
          nonce       TEXT PRIMARY KEY,
          guild_id    TEXT NOT NULL,
          expires_at  INTEGER NOT NULL,
          consumed_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO venom_connect_dashboard_capabilities (nonce, guild_id, expires_at, consumed_at)
          SELECT nonce, guild_id, expires_at, consumed_at
            FROM venom_connect_dashboard_capabilities_legacy;
        DROP TABLE venom_connect_dashboard_capabilities_legacy;
        CREATE INDEX idx_venom_connect_capabilities_expiry
          ON venom_connect_dashboard_capabilities(expires_at);
      `);
    })();
  }
  if (!hasTable('venom_connect_events')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS venom_connect_events (
        event_id          TEXT PRIMARY KEY,
        stripe_account_id TEXT,
        event_type        TEXT NOT NULL,
        livemode          INTEGER NOT NULL DEFAULT 1,
        payload_hash      TEXT NOT NULL,
        payload_json      TEXT NOT NULL,
        received_at       TEXT NOT NULL DEFAULT (datetime('now')),
        processed_at      TEXT,
        processing_error  TEXT,
        next_retry_at     TEXT,
        attempt_count     INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_venom_connect_events_type
        ON venom_connect_events(event_type, received_at);
      CREATE INDEX IF NOT EXISTS idx_venom_connect_events_account
        ON venom_connect_events(stripe_account_id, received_at);
    `);
  }
  // Account Links are bearer capabilities and webhook bodies may contain PII.
  // Keep only non-sensitive metadata and the payload hash needed for audit.
  db.prepare(`UPDATE venom_connect_onboarding_links SET url = '' WHERE url <> ''`).run();
  db.prepare(`UPDATE venom_connect_events SET payload_json = '{}' WHERE payload_json <> '{}'`).run();
}
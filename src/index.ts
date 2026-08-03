import 'dotenv/config';
import { loadEnv } from './env.js';
import { getLogger } from './logger.js';
import {
  initDatabase,
  closeDatabase,
  getDatabase,
} from './db/connection.js';
import { runMigrations } from './db/migrations.js';
import { getClient, startBot } from './discord/client.js';
import {
  wireInteractionRouter,
  registerSlashCommands,
} from './handlers/interaction-create.js';
import { onMessageCreate } from './handlers/message-create.js';
import { wireRceEventBridge } from './handlers/rce-event.js';
import { rce } from './rce/bridge.js';
import { reconnectAllServers, watcher } from './rce/reconnect.js';
import { startHealthServer } from './http/health.js';
import { runShutdown } from './lifecycle.js';
import { flushLogger } from './logger.js';
import { Events } from 'discord.js';
import { activateAll } from './modules/register.js';
import { ensureKillfeedLayout } from './discord/auto-config.js';
import { bootstrapInternalVenomTenants } from './db/repositories/venom-saas.js';
import { loadPrivateKeyFile, VenomSecretBox } from './saas/crypto.js';
import { migrateLegacyRconPasswords } from './saas/secret-store.js';
import { migrateLegacyWebhookUrls } from './saas/webhook-secret-store.js';
import { validatePersistedSecrets } from './saas/secret-readiness.js';
import { BRAND } from './brand.js';

async function main() {
  const env = loadEnv();
  const log = getLogger();

  initDatabase(env.DB_PATH);
  runMigrations(getDatabase());
  const rconMigration = migrateLegacyRconPasswords(
    new VenomSecretBox(loadPrivateKeyFile(env.VENOM_RCON_MASTER_KEY_FILE, 'VenomBot RCON master key')),
    env.VENOM_RCON_KEY_VERSION,
  );
  log.info(rconMigration, 'VenomBot RCON secrets verified and migrated');
  const webhookMigration = migrateLegacyWebhookUrls(
    new VenomSecretBox(loadPrivateKeyFile(env.VENOM_WEBHOOK_MASTER_KEY_FILE, 'VenomBot webhook master key')),
    env.VENOM_WEBHOOK_KEY_VERSION,
  );
  log.info(webhookMigration, 'VenomBot Discord webhook secrets verified and migrated');
  const persistedSecrets = validatePersistedSecrets();
  if (!persistedSecrets.ok) {
    throw new Error(`VenomBot persisted-secret validation failed: ${persistedSecrets.errors.join(',')}`);
  }
  log.info({ rcon: persistedSecrets.rcon, webhooks: persistedSecrets.webhooks }, 'VenomBot persisted secrets authenticated');
  const internalTenants = bootstrapInternalVenomTenants(env.VENOM_INTERNAL_GUILD_IDS);
  log.info(
    { entitlementMode: env.VENOM_ENTITLEMENT_MODE, internalTenants },
    'VenomBot SaaS membership foundation initialized',
  );

  wireInteractionRouter();
  const client = getClient();
  client.on(Events.MessageCreate, onMessageCreate);

  // Activate side-modules (account-link, killfeed, etc). They register their
  // own slash commands, modal handlers, and RCE listeners via the
  // registries wired above.
  await activateAll({
    client,
    rce,
    log: log.child({ scope: 'modules' }),
  });

  // Wire event handlers BEFORE init() so the bridge can attach them as soon
  // as the manager is created (otherwise they sit in a Map and never fire).
  wireRceEventBridge();
  // Wire the watcher's reaction to RCE transport errors — when rce.js
  // reports a socket failure, we force-disconnect so the next sweep sees
  // the server as missing and reconnects it with backoff.
  watcher.attachErrorListener();
  await rce.init();

  await startBot();

  try {
    await registerSlashCommands();
  } catch (e) {
    log.error({ err: e }, 'slash command registration failed');
  }

  // Patch-in killfeed channel + webhook for any guild that bootstrapped
  // before the module shipped. Idempotent — no-op for guilds that
  // already have killfeed in their layout. Done AFTER login so the
  // client has the guilds cached; otherwise the loop would be a no-op.
  for (const [, guild] of client.guilds.cache) {
    try {
      await ensureKillfeedLayout(guild);
    } catch (e) {
      log.warn(
        { err: e, guildId: guild.id },
        'killfeed layout patch failed (will retry on first enable)',
      );
    }
  }

  // Bulk-reconnect every server persisted in SQLite so the console pipeline
  // is hot before the user types anything in the sender channel.
  reconnectAllServers()
    .then((report) => log.info(report, 'post-login reconnect finished'))
    .catch((e) => log.error({ err: e }, 'post-login reconnect crashed'));

  // Start the periodic watcher so any future disconnect (server reboot,
  // network blip, manual server stop) is detected and retried with backoff.
  if (env.RCE_RECONNECT_ENABLED) {
    watcher.start(env.RCE_RECONNECT_INTERVAL_MS, env.RCE_MAX_RECONNECT_ATTEMPTS);
  } else {
    log.warn('RCE_RECONNECT_ENABLED=false — periodic reconnect watcher is OFF');
  }

  // Health server is started last so /healthz never reports "ready" before
  // we actually are (and so its shutdown ordering is well-defined).
  const healthServer = startHealthServer();
  log.info(`${BRAND.name} boot complete`);

  // Wire graceful shutdown AFTER boot. See lifecycle.ts for the ordering
  // rationale and the hard-timeout escape hatch.
  //
  // After runShutdown returns, we also write a one-line summary to stderr
  // using process.stderr.write directly. This is a belt-and-suspenders
  // measure: pino uses an async destination, and process.exit() can race
  // with the in-flight flush. The stderr line is unbuffered and always
  // survives the exit.
  const announceExit = (sig: NodeJS.Signals, r: { exitCode: 0 | 1; partial: boolean }) => {
    process.stderr.write(
      `[${BRAND.shortName}] shutdown complete (signal=${sig}, exitCode=${r.exitCode}, partial=${r.partial})\n`,
    );
    flushLogger();
    process.exit(r.exitCode);
  };
  process.on('SIGINT', () =>
    void runShutdown('SIGINT', {
      client,
      healthServer,
      stopWatcher: () => watcher.stop(),
      destroyRce: () => rce.destroy(),
      closeDatabase: () => closeDatabase(),
    }).then((r) => announceExit('SIGINT', r)),
  );
  process.on('SIGTERM', () =>
    void runShutdown('SIGTERM', {
      client,
      healthServer,
      stopWatcher: () => watcher.stop(),
      destroyRce: () => rce.destroy(),
      closeDatabase: () => closeDatabase(),
    }).then((r) => announceExit('SIGTERM', r)),
  );
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
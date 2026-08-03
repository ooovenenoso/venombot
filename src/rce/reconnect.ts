/**
 * Auto-reconnect watcher for RCE servers.
 *
 * Two paths keep every server in `servers` connected to the manager:
 *
 *   1. `reconnectAllServers()` is called once on bot boot.
 *   2. `startReconnectWatcher()` starts a setInterval that, every
 *      `RCE_RECONNECT_INTERVAL_MS` (default 5s), compares the DB rows to the
 *      manager's connected servers, and reconnects anything missing — but
 *      with per-server exponential backoff tracked in memory.
 *
 * Backoff: a server that fails to connect waits longer before the next
 * attempt:  interval * 2^attempts, capped at 5min. Resets to 0 on success.
 *
 * Password caching: SQLite is hit exactly once per (guildId, serverId), on
 * first reconnect after boot. Subsequent attempts read from the in-memory
 * cache. Clear the cache when the server is removed or its password is
 * updated (we expose `forgetServer()` for that).
 */
import { getDatabase } from '../db/connection.js';
import { getLogger } from '../logger.js';
import { RCEEvent } from 'rce.js';
import { serverIdFromIdentifier } from './identifier.js';
import { rce } from './bridge.js';
import { authorizeVenomAccess } from '../saas/membership.js';
import { loadEnv } from '../env.js';
import { resolveRuntimeRconPassword } from '../saas/secret-store.js';

interface ServerRow {
  id: string;
  guild_id: string;
  label: string;
  host: string;
  port: number;
  password: string;
}

export interface ReconnectReport {
  total: number;
  connected: number;
  denied: Array<{ id: string; guildId: string; reason: string }>;
  failed: Array<{ id: string; host: string; port: number; error: string }>;
}

interface BackoffState {
  attempts: number;
  nextEligibleAt: number; // ms epoch
  /** Most recent error message from rce.connect; cleared on success. */
  lastError: string | null;
  /** When this server was last successfully connected. ms epoch. */
  lastConnectedAt: number | null;
}

/** Public read-only snapshot for /admin status and tests. */
export interface ServerReconnectSnapshot {
  attempts: number;
  nextEligibleAt: number;
  lastError: string | null;
  lastConnectedAt: number | null;
  isInBackoff: boolean;
}

/** Max backoff cap — no matter what, retry at least every 5min. */
const BACKOFF_CAP_MS = 5 * 60_000;

class ReconnectWatcher {
  private attempts = new Map<string, BackoffState>();
  private timer: NodeJS.Timeout | null = null;
  private passwordCache = new Map<string, string>(); // key = `<gid>:<sid>`
  private membershipWarnings = new Set<string>();

  /** Drop a cached password. Call when a server is removed/edited. */
  forgetServer(guildId: string, serverId: string): void {
    this.passwordCache.delete(`${guildId}:${serverId}`);
    this.attempts.delete(`${guildId}:${serverId}`);
    this.membershipWarnings.delete(`${guildId}:${serverId}`);
  }

  private getPassword(guildId: string, serverId: string): string | null {
    const cacheKey = `${guildId}:${serverId}`;
    const cached = this.passwordCache.get(cacheKey);
    if (cached !== undefined) return cached;

    try {
      const password = resolveRuntimeRconPassword(guildId, serverId);
      this.passwordCache.set(cacheKey, password);
      return password;
    } catch (error) {
      getLogger().error({ err: error, guildId, serverId }, 'encrypted RCON credential could not be loaded');
      return null;
    }
  }

  private isEligible(key: string, now: number): boolean {
    const state = this.attempts.get(key);
    if (!state) return true; // never tried → eligible immediately
    return now >= state.nextEligibleAt;
  }

  private recordFailure(key: string, now: number, baseIntervalMs: number, err?: string): void {
    const prev = this.attempts.get(key);
    const attempts = (prev?.attempts ?? 0) + 1;
    // 2^attempts, capped
    const delay = Math.min(BACKOFF_CAP_MS, baseIntervalMs * 2 ** attempts);
    this.attempts.set(key, {
      attempts,
      nextEligibleAt: now + delay,
      lastError: err ?? prev?.lastError ?? null,
      lastConnectedAt: prev?.lastConnectedAt ?? null,
    });
  }

  private recordSuccess(key: string, now: number): void {
    this.attempts.set(key, {
      attempts: 0,
      nextEligibleAt: 0,
      lastError: null,
      lastConnectedAt: now,
    });
  }

  /**
   * Public read-only snapshot of reconnect state for a given server.
   * Returns null if no state has been recorded (server has never been
   * observed — usually means a brand-new DB row that hasn't swept yet).
   */
  getServerSnapshot(guildId: string, serverId: string, now = Date.now()): ServerReconnectSnapshot | null {
    const state = this.attempts.get(`${guildId}:${serverId}`);
    if (!state) return null;
    return {
      attempts: state.attempts,
      nextEligibleAt: state.nextEligibleAt,
      lastError: state.lastError,
      lastConnectedAt: state.lastConnectedAt,
      isInBackoff: state.nextEligibleAt > now,
    };
  }

  /**
   * One full sweep: enumerate DB servers, compare with manager, reconnect
   * anything missing or whose socket went away. Returns the report.
   */
  async sweep(baseIntervalMs: number): Promise<ReconnectReport> {
    const log = getLogger();
    const db = getDatabase();
    const rows = db
      .prepare(
        'SELECT id, guild_id, label, host, port, password FROM servers',
      )
      .all() as ServerRow[];

    // Build the set of currently-connected identifiers from the manager.
    let connected = new Set<string>();
    try {
      await rce.init();
      const list = rce.getManager?.()?.getServers?.() ?? [];
      connected = new Set(
        list.map((s: any) => s.identifier).filter(Boolean) as string[],
      );
    } catch (e) {
      log.warn({ err: e }, 'reconnect-sweep: getServers failed');
    }

    const now = Date.now();
    const report: ReconnectReport = {
      total: rows.length,
      connected: 0,
      denied: [],
      failed: [],
    };

    const entitlementMode = loadEnv().VENOM_ENTITLEMENT_MODE;
    for (const row of rows) {
      const id = `${row.guild_id}:${row.id}`;
      const isUp = connected.has(id);
      const gate = authorizeVenomAccess(
        { guildId: row.guild_id, serverId: row.id, action: 'background' },
        entitlementMode,
      );
      if (gate.wouldDeny && !this.membershipWarnings.has(id)) {
        this.membershipWarnings.add(id);
        log.warn(
          {
            guildId: row.guild_id,
            serverId: row.id,
            membershipStatus: gate.membershipStatus,
            reason: gate.reason,
            mode: gate.mode,
          },
          'reconnect-watcher: membership gate would deny server',
        );
      } else if (!gate.wouldDeny) {
        this.membershipWarnings.delete(id);
      }
      if (!gate.allowed) {
        report.denied.push({ id: row.id, guildId: row.guild_id, reason: gate.reason });
        this.attempts.delete(id);
        this.passwordCache.delete(id);
        if (isUp) {
          try {
            await rce.disconnect(row.guild_id, row.id);
          } catch (error) {
            log.warn({ err: error, guildId: row.guild_id, serverId: row.id }, 'reconnect-watcher: denied server disconnect failed');
          }
        }
        continue;
      }

      if (isUp) {
        this.recordSuccess(id, now);
        report.connected += 1;
        continue;
      }

      if (!this.isEligible(id, now)) {
        // Still in backoff window — skip silently.
        continue;
      }

      const password = this.getPassword(row.guild_id, row.id);
      if (!password) {
        this.recordFailure(id, now, baseIntervalMs, 'no password in DB');
        report.failed.push({
          id: row.id,
          host: row.host,
          port: row.port,
          error: 'no password in DB',
        });
        continue;
      }

      try {
        const ok = await rce.connect(row.guild_id, row.id, {
          host: row.host,
          port: row.port,
          password,
        });
        if (ok) {
          log.info(
            {
              id: row.id,
              host: row.host,
              port: row.port,
              label: row.label,
              wasReconnect: this.attempts.has(id),
            },
            'reconnect-sweep: connected',
          );
          this.recordSuccess(id, now);
          report.connected += 1;
        } else {
          this.recordFailure(id, now, baseIntervalMs, 'addServer returned false');
          report.failed.push({
            id: row.id,
            host: row.host,
            port: row.port,
            error: 'addServer returned false',
          });
        }
      } catch (e: any) {
        const err = String(e?.message ?? e);
        this.recordFailure(id, now, baseIntervalMs, err);
        log.warn(
          {
            err,
            id: row.id,
            host: row.host,
            port: row.port,
            attempts: this.attempts.get(id)?.attempts,
          },
          'reconnect-sweep: failed',
        );
        report.failed.push({
          id: row.id,
          host: row.host,
          port: row.port,
          error: err,
        });
      }
    }

    return report;
  }

  /**
   * Subscribe to RCEEvent.Error so we react when rce.js detects a transport
   * failure on a live socket. Without this, the next sweep would still see the
   * server in manager.getServers() (rce.js never auto-removes on error) and
   * mistakenly count it as healthy. We force-remove it from the manager so the
   * sweep treats it as missing and reconnects with backoff.
   */
  attachErrorListener(): void {
    const log = getLogger();
    rce.on(RCEEvent.Error, async (payload: any) => {
      const id = payload?.server?.identifier;
      if (!id) return;
      const [guildId, serverId] = id.split(':', 2);
      log.warn(
        {
          serverId,
          guildId,
          err: String(payload?.error ?? 'unknown').slice(0, 200),
        },
        'reconnect-watcher: rce error event, forcing disconnect',
      );
      // Invalidate backoff state so the next sweep retries immediately with
      // a fresh attempt counter (the previous attempt was not the user's
      // fault — the server just hiccupped).
      this.attempts.delete(id);
      try {
        await rce.disconnect(guildId, serverId);
      } catch (e) {
        log.warn({ err: e, id }, 'reconnect-watcher: disconnect after error failed');
      }
    });
  }

  /**
   * Start the periodic watcher. Idempotent — calling twice does nothing.
   * Reads interval from env at call time so tests can override later.
   */
  start(intervalMs: number, maxAttempts: number): void {
    if (this.timer) return;
    const log = getLogger();

    const tick = async (): Promise<void> => {
      try {
        const report = await this.sweep(intervalMs);
        if (report.total > 0 && (report.failed.length > 0 || report.denied.length > 0)) {
          log.warn(
            {
              total: report.total,
              connected: report.connected,
              denied: report.denied.length,
              failed: report.failed.length,
              deniedSample: report.denied.slice(0, 3),
              sample: report.failed.slice(0, 3),
            },
            'reconnect-watcher: state',
          );
        }
      } catch (e) {
        log.error({ err: e }, 'reconnect-watcher: tick threw');
      }
    };

    // Fire once immediately, then schedule.
    void tick();
    this.timer = setInterval(tick, intervalMs);
    log.info(
      {
        intervalMs,
        maxAttempts,
        backoffCap: BACKOFF_CAP_MS,
      },
      'reconnect-watcher: started',
    );
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const watcher = new ReconnectWatcher();

/**
 * One-shot reconnect on bot boot. Does NOT start the periodic loop; call
 * `watcher.start()` after boot for that.
 */
export async function reconnectAllServers(): Promise<ReconnectReport> {
  return watcher.sweep(5_000); // base interval only used for backoff math
}

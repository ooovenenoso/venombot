import { RCEIntent, type RCEManager as RCEManagerT } from 'rce.js';
import { getLogger } from '../logger.js';
import { buildIdentifier } from './identifier.js';
import { loadEnv } from '../env.js';
import { authorizeVenomAccess } from '../saas/membership.js';

type RCEManagerCtor = new (opts: any) => RCEManagerT;

async function resolveRCEManager(): Promise<RCEManagerCtor> {
  // CJS interop: rce.js is a vendored CJS module. Works under both vitest and node.
  const RCE: any = await import('rce.js');
  const ctor = RCE.default?.default ?? RCE.default ?? RCE.RCEManager;
  if (typeof ctor !== 'function') {
    throw new Error(`RCEManager not found in rce.js export (keys: ${Object.keys(RCE).join(',')})`);
  }
  return ctor as RCEManagerCtor;
}

export type RceEventHandler = (payload: any) => void | Promise<void>;
export type RceEventName = string;

export class VenomRceAccessDeniedError extends Error {
  constructor(
    public readonly guildId: string,
    public readonly serverId: string,
    public readonly accessReason: string,
  ) {
    super(`VenomBot membership denied RCE access for ${guildId}:${serverId} (${accessReason})`);
    this.name = 'VenomRceAccessDeniedError';
  }
}

export const SERVER_INTENTS: RCEIntent[] = [RCEIntent.PlayerList, RCEIntent.ServerInfo];

class RCEBridge {
  private manager: RCEManagerT | null = null;
  private eventHandlers = new Map<RceEventName, Set<RceEventHandler>>();
  private wirePromise: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.manager) return;
    if (this.wirePromise) return this.wirePromise;
    this.wirePromise = (async () => {
      const log = getLogger();
      const Ctor = await resolveRCEManager();
      this.manager = new Ctor({ logger: { level: 3 } });
      log.info('RCEBridge initialized');
      this.attachPendingHandlers();
    })();
    return this.wirePromise;
  }

  /**
   * Subscribe every handler previously registered via `on()` to the actual
   * manager's EventEmitter. Called once the manager exists. Without this,
   * handlers registered before `connect()` would be stored in the internal
   * Map but never invoked because the manager didn't exist yet.
   */
  private attachPendingHandlers(): void {
    if (!this.manager) return;
    const log = getLogger();
    for (const [eventName, handlers] of this.eventHandlers.entries()) {
      this.manager.on(eventName as any, async (payload: any) => {
        for (const h of handlers) {
          try {
            await h(payload);
          } catch (e) {
            log.error({ err: e, event: eventName }, 'event handler threw');
          }
        }
      });
      log.info({ event: eventName, handlerCount: handlers.size }, 'rce handler attached to manager');
    }
  }

  private requireSaasAccess(guildId: string, serverId: string): void {
    const mode = loadEnv().VENOM_ENTITLEMENT_MODE;
    try {
      const gate = authorizeVenomAccess({ guildId, serverId, action: 'background' }, mode);
      if (gate.wouldDeny) {
        getLogger().warn(
          { guildId, serverId, reason: gate.reason, membershipStatus: gate.membershipStatus, mode },
          'VenomBot membership gate would deny RCE operation',
        );
      }
      if (!gate.allowed) throw new VenomRceAccessDeniedError(guildId, serverId, gate.reason);
    } catch (error) {
      if (error instanceof VenomRceAccessDeniedError) throw error;
      // Tests and very early bootstrap paths can invoke the bridge before SQLite is
      // initialized. Observe/off stay non-disruptive; enforce fails closed.
      if (mode === 'enforce') {
        throw new VenomRceAccessDeniedError(guildId, serverId, 'membership_check_failed');
      }
      getLogger().warn(
        { err: error, guildId, serverId, mode },
        'VenomBot membership check unavailable; allowing RCE operation outside enforce mode',
      );
    }
  }

  async connect(
    guildId: string,
    serverId: string,
    opts: { host: string; port: number; password: string },
  ): Promise<boolean> {
    this.requireSaasAccess(guildId, serverId);
    await this.init();
    const identifier = buildIdentifier(guildId, serverId);
    return this.manager!.addServer({
      identifier,
      rcon: { host: opts.host, port: opts.port, password: opts.password },
      state: [],
      intents: SERVER_INTENTS,
    });
  }

  async disconnect(guildId: string, serverId: string): Promise<void> {
    if (!this.manager) return;
    const identifier = buildIdentifier(guildId, serverId);
    if (typeof this.manager.removeServer === 'function') {
      this.manager.removeServer(identifier);
    }
  }

  async sendCommand(guildId: string, serverId: string, command: string): Promise<string | undefined> {
    this.requireSaasAccess(guildId, serverId);
    await this.init();
    const identifier = buildIdentifier(guildId, serverId);
    return this.manager!.sendCommand(identifier, command);
  }

  async fetchInfo(guildId: string, serverId: string): Promise<unknown> {
    this.requireSaasAccess(guildId, serverId);
    await this.init();
    const identifier = buildIdentifier(guildId, serverId);
    return this.manager!.fetchInfo(identifier);
  }

  on(eventName: RceEventName, handler: RceEventHandler): void {
    if (!this.eventHandlers.has(eventName)) this.eventHandlers.set(eventName, new Set());
    this.eventHandlers.get(eventName)!.add(handler);
    if (this.manager) {
      // Manager already exists; attach this single handler immediately.
      this.manager.on(eventName as any, async (payload: any) => {
        const log = getLogger();
        for (const h of this.eventHandlers.get(eventName)!) {
          try {
            await h(payload);
          } catch (e) {
            log.error({ err: e, event: eventName }, 'event handler threw');
          }
        }
      });
    }
    // Otherwise the handler will be attached by attachPendingHandlers() once
    // init() creates the manager.
  }

  destroy(): void {
    if (this.manager) {
      this.manager.destroy();
      this.manager = null;
    }
    this.eventHandlers.clear();
    this.wirePromise = null;
  }

  /**
   * Read-only handle for diagnostics and the reconnect watcher. Returns the
   * underlying EventEmitter so callers can introspect server list.
   * NEVER use this to mutate state — go through connect/disconnect/sendCommand.
   */
  getManager(): RCEManagerT | null {
    return this.manager;
  }
}

export const rce = new RCEBridge();
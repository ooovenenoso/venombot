import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

function isPrivateIpv4(address: string): boolean {
  const p = address.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  return p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224
    || (p[0] === 100 && p[1] >= 64 && p[1] <= 127)
    || (p[0] === 169 && p[1] === 254)
    || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)
    || (p[0] === 192 && p[1] === 168)
    || (p[0] === 198 && (p[1] === 18 || p[1] === 19))
    || (p[0] === 192 && p[1] === 0 && p[2] === 2)
    || (p[0] === 198 && p[1] === 51 && p[2] === 100)
    || (p[0] === 203 && p[1] === 0 && p[2] === 113);
}

function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPrivateIpv4(address);
  if (version !== 6) return true;
  const lower = address.toLowerCase();
  if (lower.startsWith('::ffff:')) return isPrivateIpv4(lower.slice(7));
  return lower === '::' || lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd')
    || /^fe[89ab]/.test(lower) || lower.startsWith('2001:db8:');
}

export async function resolvePublicRconEndpoint(host: string, port: number): Promise<{
  normalizedHost: string; resolvedAddress: string; fingerprint: string;
}> {
  const normalizedHost = host.trim().toLowerCase().replace(/\.$/, '');
  const addresses = await lookup(normalizedHost, { all: true, verbatim: true });
  if (!addresses.length) throw new Error('The RCON hostname did not resolve.');
  if (addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new Error('Private, loopback, link-local and reserved RCON addresses are not accepted for hosted onboarding.');
  }
  const resolvedAddress = [...addresses.map((entry) => entry.address.toLowerCase())].sort()[0];
  const fingerprint = createHash('sha256').update(`${resolvedAddress}:${port}`).digest('hex');
  return { normalizedHost, resolvedAddress, fingerprint };
}

function sanitizedIdentity(info: unknown): Record<string, unknown> {
  if (info && typeof info === 'object' && !Array.isArray(info)) {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(info as Record<string, unknown>)) {
      if (!/(name|host|map|player|max|version|protocol|world|seed|size)/i.test(key)) continue;
      if (typeof value === 'string') result[key] = value.slice(0, 200);
      else if (typeof value === 'number' || typeof value === 'boolean') result[key] = value;
    }
    return Object.keys(result).length ? result : { verified: true, responseType: 'object' };
  }
  return { verified: true, responseType: typeof info, responsePreview: String(info ?? '').slice(0, 200) };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out.`)), timeoutMs); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function verifyTemporaryRcon(input: {
  sessionId: string; host: string; port: number; password: string; timeoutMs: number;
}): Promise<{ fingerprint: string; normalizedHost: string; resolvedAddress: string; identity: Record<string, unknown> }> {
  const endpoint = await resolvePublicRconEndpoint(input.host, input.port);
  const module: any = await import('rce.js');
  const Ctor = module.default?.default ?? module.default ?? module.RCEManager;
  if (typeof Ctor !== 'function') throw new Error('RCE verifier is unavailable.');
  const manager: any = new Ctor({ logger: { level: 0 } });
  const identifier = `venom-onboarding:${input.sessionId}`;
  try {
    const connected = await withTimeout(manager.addServer({
      identifier,
      rcon: { host: endpoint.resolvedAddress, port: input.port, password: input.password },
      state: [],
      intents: [],
    }), input.timeoutMs, 'RCON connection');
    if (!connected) throw new Error('RCON rejected the endpoint or credentials.');
    const info = await withTimeout(manager.fetchInfo(identifier), input.timeoutMs, 'RCON serverinfo');
    if (info == null) throw new Error('RCON connected but serverinfo verification returned no data.');
    return { ...endpoint, identity: sanitizedIdentity(info) };
  } finally {
    try { manager.removeServer(identifier); } catch {}
    try { manager.destroy(); } catch {}
  }
}

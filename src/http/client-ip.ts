import { isIP } from 'node:net';

const normalizeIp = (value: string): string => value.trim().replace(/^::ffff:/, '');

export function resolveClientIp(
  remoteAddress: string | null | undefined,
  forwardedFor: string | string[] | undefined,
  trustedProxyAddresses: ReadonlySet<string>,
): string {
  const remote = normalizeIp(remoteAddress ?? 'unknown');
  if (!trustedProxyAddresses.has(remote)) return remote;

  const raw = Array.isArray(forwardedFor) ? forwardedFor.join(',') : String(forwardedFor ?? '');
  const forwarded = raw.split(',').map(normalizeIp).filter(Boolean);
  if (forwarded.length === 0 || forwarded.some((address) => isIP(address) === 0)) return remote;

  const chain = [...forwarded, remote];
  while (chain.length > 1 && trustedProxyAddresses.has(chain[chain.length - 1]!)) chain.pop();
  return chain[chain.length - 1] ?? remote;
}

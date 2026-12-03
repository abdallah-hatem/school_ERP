import { createHash, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import type { ServiceKeys } from '../../../config';

/*
 * The service key's rules (docs/ARCHITECTURE.md → Public website and the internal service API),
 * pure so they are tested alone. A service-key route is reached only (1) from inside the server —
 * Traefik never routes `/internal/*` from outside; (2) from a private socket peer carrying no
 * Cloudflare or proxy forwarding header; (3) with the key. Every failure is the same 401
 * `SERVICE_KEY_INVALID`; only the log says which cause, never the key.
 */

/** The keys a deployment accepts (from env, validated at boot: `serviceKeysFrom`). */
export type { ServiceKeys };

/** Why a request was refused — for the log only; the answer is the same for every cause. */
export type ServiceKeyRefusal =
  /** No `Authorization` header, or not the `Service` scheme. */
  | 'missing'
  /** A `Service` key that is neither the current nor the next one. */
  | 'wrong'
  /** The socket peer isn't loopback, unique-local or RFC 1918. */
  | 'public-peer'
  /** A Cloudflare or proxy forwarding header: the request came through Traefik, not from inside. */
  | 'forwarded'
  /** A `Service` key sent to a route that doesn't take one (it isn't a session). */
  | 'not-a-service-route';

/** Loopback, unique-local (fc00::/7) and RFC 1918: the server and its Docker networks. */
const PRIVATE = new BlockList();
PRIVATE.addSubnet('127.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE.addAddress('::1', 'ipv6');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');

/**
 * Whether the socket's peer is on the server's private network. An IPv4 peer on a dual-stack
 * socket (`::ffff:172.18.0.5`) counts as its IPv4 address. Anything unreadable is not private.
 */
export function isPrivatePeer(address: string | undefined | null): boolean {
  if (!address) return false;
  const v = address.trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(v)?.[1];
  const ip = mapped ?? v;
  const family = isIP(ip);
  if (family === 4) return PRIVATE.check(ip, 'ipv4');
  if (family === 6) return PRIVATE.check(ip, 'ipv6');
  return false;
}

/**
 * Headers only a proxy adds: Traefik's `X-Forwarded-*` and `X-Real-Ip`, the standard `Forwarded`
 * and `Via`, Cloudflare's `CF-*` and `True-Client-IP`. The website's server calls the API directly
 * and sends none of them, so any one means the request came in from outside.
 */
export function forwardingHeaderIn(headers: Record<string, unknown>): string | null {
  for (const name of Object.keys(headers)) {
    const h = name.toLowerCase();
    if (
      h.startsWith('x-forwarded-') ||
      h.startsWith('cf-') ||
      h === 'forwarded' ||
      h === 'via' ||
      h === 'x-real-ip' ||
      h === 'true-client-ip'
    ) {
      return h;
    }
  }
  return null;
}

/** The key from `Authorization: Service <key>` (scheme in any case), or null. */
export function serviceKeyFrom(authorization: string | string[] | undefined): string | null {
  const header = Array.isArray(authorization) ? authorization[0] : authorization;
  if (!header) return null;
  const match = /^Service[ \t]+(\S+)[ \t]*$/i.exec(header.trim());
  return match?.[1] ?? null;
}

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/**
 * Whether `presented` is the current or the next key. Compared as SHA-256 digests with
 * `timingSafeEqual` (equal lengths, so no early exit on length), and against both keys every time,
 * so the answer's timing says nothing about the key or which one matched.
 */
export function keyMatches(presented: string, keys: ServiceKeys): boolean {
  const given = digest(presented);
  const current = timingSafeEqual(given, digest(keys.current));
  // The next key's slot is compared even when unset (against a value nobody can send), so a
  // deployment mid-rotation and one without take the same time.
  const next = timingSafeEqual(given, digest(keys.next ?? `\0unset\0${keys.current}`));
  return current || (keys.next !== null && next);
}

/** Whether a route path (`/internal/website/v1/jobs`) lies under a caller's prefix. */
export function underPrefix(path: string, prefix: string): boolean {
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${p.replace(/\/+$/, '')}/`.startsWith(prefix);
}

/** What the guard knows about a request to a `@ServiceKey` route. */
export interface ServiceKeyRequestFacts {
  authorization: string | string[] | undefined;
  headers: Record<string, unknown>;
  /** The TCP socket's peer — never `req.ip`, which follows `X-Forwarded-For` when trusted. */
  peer: string | undefined;
}

/**
 * Why a request to a service-key route is refused, or null when it may pass. Checked in this
 * order: the network (a forwarding header, a public peer), then the key.
 */
export function serviceKeyRefusal(
  facts: ServiceKeyRequestFacts,
  keys: ServiceKeys,
): ServiceKeyRefusal | null {
  if (forwardingHeaderIn(facts.headers)) return 'forwarded';
  if (!isPrivatePeer(facts.peer)) return 'public-peer';
  const presented = serviceKeyFrom(facts.authorization);
  if (presented === null) return 'missing';
  return keyMatches(presented, keys) ? null : 'wrong';
}

import { isIP } from 'node:net';

/*
 * The visitor's IP as the website sees it (docs/ARCHITECTURE.md → Public website → Abuse). The
 * website sends it to the ERP in `X-Applicant-Ip` on every read and submission a visitor causes, and
 * counts its own rate limits by it.
 *
 * - Behind Cloudflare (`TRUST_CLOUDFLARE=true` or `1`, set on the environments Cloudflare proxies —
 *   the API reads the same switch; any other value stops the website from starting):
 *   `CF-Connecting-IP`, the address Cloudflare saw. Never believed otherwise — anyone can write it.
 * - Behind Traefik (`TRUST_PROXY=1`, set on every deployed environment — the website's port is
 *   never published, so every connection comes from Traefik): the last `X-Forwarded-For` hop, the
 *   address that opened the connection to Traefik (Traefik appends it). Earlier hops are the
 *   caller's own words and are never read.
 * - Otherwise (`TRUST_PROXY` unset: a website reached directly) `X-Forwarded-For` is ignored
 *   altogether — the caller could write any hop, and Next fills that header with the socket's
 *   address only when the caller sent none — and the socket's own peer is used, stamped on every
 *   request by `lib/security/socket-peer.ts` (`SOCKET_PEER_HEADER`, overwritten whatever the caller sent).
 * Not one valid address → null: the ERP then counts the read as the website's own.
 */

/** The connection's peer address, set by the server on every request (`lib/security/socket-peer.ts`). */
export const SOCKET_PEER_HEADER = 'x-website-peer-ip';

const MAX_IP_LENGTH = 45;

/** One IP address, or null. `::ffff:1.2.3.4` is the IPv4 address it carries. */
export function normalizeIp(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value || value.length > MAX_IP_LENGTH || value.includes('%')) return null;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value);
  const ip = mapped?.[1] ?? value;
  return isIP(ip) === 0 ? null : ip;
}

/** The values that turn `TRUST_CLOUDFLARE` on; unset or empty is off, anything else is refused. */
const CLOUDFLARE_ON = new Set(['true', '1']);

/**
 * Whether `TRUST_CLOUDFLARE` is on. Throws on a value that is neither on nor empty — run at start-up
 * (`instrumentation.ts`), so a typo like `yes` stops the website instead of quietly trusting no one.
 */
export function trustCloudflare(env: Record<string, string | undefined> = process.env): boolean {
  const raw = env.TRUST_CLOUDFLARE?.trim() ?? '';
  if (raw === '') return false;
  if (CLOUDFLARE_ON.has(raw)) return true;
  throw new Error(`TRUST_CLOUDFLARE must be "true", "1" or unset, not "${raw}"`);
}

/** The visitor's IP from a request's headers (see above), or null. */
export function visitorIp(
  headers: Pick<Headers, 'get'>,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (CLOUDFLARE_ON.has(env.TRUST_CLOUDFLARE?.trim() ?? '')) {
    const cf = normalizeIp(headers.get('cf-connecting-ip'));
    if (cf) return cf;
  }
  if (env.TRUST_PROXY === '1') {
    const hops = headers.get('x-forwarded-for')?.split(',') ?? [];
    return normalizeIp(hops[hops.length - 1]);
  }
  return normalizeIp(headers.get(SOCKET_PEER_HEADER));
}

/** An IPv6 address's eight groups (a valid address only). */
function ipv6Groups(ip: string): number[] {
  let address = ip.toLowerCase();
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number) as [number, number, number, number];
    address = `${address.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', rest] = address.split('::');
  const parse = (part: string) => (part ? part.split(':').map((g) => parseInt(g, 16)) : []);
  const left = parse(head);
  if (rest === undefined) return left;
  const right = parse(rest);
  return [...left, ...new Array<number>(8 - left.length - right.length).fill(0), ...right];
}

/**
 * Who a visitor counts as in the website's rate limits — the same rule as the ERP's `website`
 * bucket: an IPv4 address as itself, an IPv6 one by its /64 (one household or phone gets a whole
 * /64 and could rotate within it).
 */
export function visitorKey(ip: string): string {
  const v = normalizeIp(ip) ?? ip.trim();
  if (isIP(v) !== 6) return v;
  return `${ipv6Groups(v)
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(':')}::/64`;
}

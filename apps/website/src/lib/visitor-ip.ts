import { isIP } from 'node:net';

/*
 * The visitor's IP as the website sees it (docs/ARCHITECTURE.md → Public website → Abuse). The
 * website sends it to the ERP in `X-Applicant-Ip` on every read and submission a visitor causes, and
 * counts its own rate limits by it.
 *
 * - Behind Cloudflare (`TRUST_CLOUDFLARE=1`, set on the environments Cloudflare proxies):
 *   `CF-Connecting-IP`, the address Cloudflare saw. Never believed otherwise — anyone can write it.
 * - Otherwise the last `X-Forwarded-For` hop: the address of whoever opened the connection to the
 *   nearest proxy (Traefik appends it; Next's own server sets it to the socket's peer when no proxy
 *   did). Earlier hops are the caller's own words and are never read.
 * Not one valid address → null: the ERP then counts the read as the website's own.
 */

const MAX_IP_LENGTH = 45;

/** One IP address, or null. `::ffff:1.2.3.4` is the IPv4 address it carries. */
export function normalizeIp(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value || value.length > MAX_IP_LENGTH || value.includes('%')) return null;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value);
  const ip = mapped?.[1] ?? value;
  return isIP(ip) === 0 ? null : ip;
}

/** The visitor's IP from a request's headers (see above), or null. */
export function visitorIp(
  headers: Pick<Headers, 'get'>,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (env.TRUST_CLOUDFLARE === '1') {
    const cf = normalizeIp(headers.get('cf-connecting-ip'));
    if (cf) return cf;
  }
  const hops = headers.get('x-forwarded-for')?.split(',') ?? [];
  return normalizeIp(hops[hops.length - 1]);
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

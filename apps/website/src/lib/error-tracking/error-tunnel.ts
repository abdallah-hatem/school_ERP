import 'server-only';
import { readWithin } from '@/lib/security/body';
import { MINUTE_MS, VisitorAndTotalLimiter } from '@/lib/security/rate-limit';
import { visitorIp } from '@/lib/security/visitor-ip';

/*
 * The GlitchTip tunnel (docs/ERROR_TRACKING.md → The public website): the browser posts its error
 * reports to the website's own origin (`/error-reports`, `ERROR_TUNNEL_PATH`), and the website's
 * server forwards them to GlitchTip. So the pages' CSP stays `connect-src 'self'`, no browser ever
 * talks to GlitchTip, and GlitchTip needs no public address (docs/ARCHITECTURE.md → Hosting).
 *
 * Forwards **only** to the configured GlitchTip, and only reports for the website's own project:
 * - the envelope's header must name the browser's DSN (`NEXT_PUBLIC_SENTRY_DSN`, baked into the
 *   build): the same host, public key and project — anything else is refused (403), so the tunnel
 *   is never a way to post to another server or project;
 * - the target comes from the server's env, never from the request: the server's DSN
 *   (`SENTRY_DSN`, which may be GlitchTip's internal address) or else the browser's;
 * - at most 256 KB (declared and as read, within 10 s), no compressed bodies, 60 reports a minute
 *   per visitor and 300 a minute in all (both checked together: a crowd of addresses can't flood
 *   GlitchTip), 5 s to forward; nothing from the visitor's request but the envelope is sent on;
 * - the upstream address carries `?sentry_key=<public key>` (the way Sentry's own tunnel examples
 *   post), so GlitchTip authenticates the report even without the envelope's DSN header.
 * Without a browser DSN there is nothing to tunnel: 404.
 */

export const ERROR_TUNNEL_MAX_BYTES = 256 * 1024;
export const ERROR_TUNNEL_TIMEOUT_MS = 5_000;
export const ERROR_TUNNEL_READ_TIMEOUT_MS = 10_000;
export const ERROR_TUNNEL_PER_MINUTE = 60;
export const ERROR_TUNNEL_TOTAL_PER_MINUTE = 300;

export interface DsnParts {
  origin: string;
  /** Any path before the project id (a GlitchTip behind a sub-path). */
  pathPrefix: string;
  publicKey: string;
  projectId: string;
}

/** A DSN's parts (`https://<key>@<host>[/<prefix>]/<project id>`), or null. */
export function parseDsn(dsn: string | undefined | null): DsnParts | null {
  const value = dsn?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const segments = url.pathname.split('/').filter(Boolean);
    const projectId = segments.pop();
    if (!url.username || !projectId || !/^\d+$/.test(projectId)) return null;
    return {
      origin: url.origin,
      pathPrefix: segments.length ? `/${segments.join('/')}` : '',
      publicKey: decodeURIComponent(url.username),
      projectId,
    };
  } catch {
    return null;
  }
}

export interface TunnelConfig {
  /** The DSN a report must name (the browser's). */
  allowed: DsnParts;
  /** Where reports go: GlitchTip's envelope endpoint for that project. */
  upstream: string;
}

/** The tunnel's configuration from env, or null (no browser DSN: tunnel off). */
export function tunnelConfigFrom(env: Record<string, string | undefined>): TunnelConfig | null {
  const allowed = parseDsn(env.NEXT_PUBLIC_SENTRY_DSN);
  if (!allowed) return null;
  const target = parseDsn(env.SENTRY_DSN) ?? allowed;
  const upstream = `${target.origin}${target.pathPrefix}/api/${allowed.projectId}/envelope/`;
  return { allowed, upstream: `${upstream}?sentry_key=${encodeURIComponent(allowed.publicKey)}` };
}

/** Whether an envelope's first line names exactly the allowed DSN. */
export function envelopeNamesDsn(envelope: Uint8Array, allowed: DsnParts): boolean {
  const newline = envelope.indexOf(0x0a);
  const headerLine = new TextDecoder().decode(newline >= 0 ? envelope.subarray(0, newline) : envelope);
  let header: unknown;
  try {
    header = JSON.parse(headerLine);
  } catch {
    return false;
  }
  const dsn = typeof header === 'object' && header !== null && 'dsn' in header ? header.dsn : undefined;
  const named = typeof dsn === 'string' ? parseDsn(dsn) : null;
  return (
    named !== null &&
    named.origin === allowed.origin &&
    named.pathPrefix === allowed.pathPrefix &&
    named.publicKey === allowed.publicKey &&
    named.projectId === allowed.projectId
  );
}

export interface TunnelDeps {
  config: TunnelConfig | null;
  fetch: typeof fetch;
  limiter: Pick<VisitorAndTotalLimiter, 'hit'>;
}

const answer = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });

/** Handles one `POST /error-reports`. */
export async function forwardErrorReport(req: Request, deps: TunnelDeps): Promise<Response> {
  const { config } = deps;
  if (!config) return answer(404);
  if (deps.limiter.hit(visitorIp(req.headers)) !== null) return answer(429);
  const encoding = req.headers.get('content-encoding');
  if (encoding && encoding.toLowerCase() !== 'identity') return answer(415);
  const declared = req.headers.get('content-length');
  if (declared !== null && !(Number(declared) <= ERROR_TUNNEL_MAX_BYTES)) return answer(413);

  const read = await readWithin(req.body, ERROR_TUNNEL_MAX_BYTES, ERROR_TUNNEL_READ_TIMEOUT_MS);
  if (!read.ok) return answer(read.reason === 'too-large' ? 413 : 408);
  const envelope = read.bytes;
  if (!envelopeNamesDsn(envelope, config.allowed)) return answer(403);

  try {
    const res = await deps.fetch(config.upstream, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-sentry-envelope' },
      body: envelope as BodyInit,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(ERROR_TUNNEL_TIMEOUT_MS),
    });
    await res.body?.cancel().catch(() => undefined);
    return answer(res.ok ? 200 : 502);
  } catch {
    // GlitchTip down never affects anyone: the browser's SDK drops the report.
    return answer(502);
  }
}

let deps: TunnelDeps | null = null;

/** The process's tunnel (configured from env on first use). */
export function errorTunnel(req: Request): Promise<Response> {
  deps ??= {
    // Named one by one: the build inlines `process.env.NEXT_PUBLIC_…` only where it is written out.
    config: tunnelConfigFrom({ NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN, SENTRY_DSN: process.env.SENTRY_DSN }),
    fetch: (input, init) => fetch(input, init),
    limiter: new VisitorAndTotalLimiter('error-reports', ERROR_TUNNEL_PER_MINUTE, ERROR_TUNNEL_TOTAL_PER_MINUTE, MINUTE_MS),
  };
  return forwardErrorReport(req, deps);
}

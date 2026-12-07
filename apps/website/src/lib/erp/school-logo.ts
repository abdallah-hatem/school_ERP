import 'server-only';
import { erp, isErpError, type ErpClient, type ErpLogo } from './erp';
import { getSchoolProfile, type SchoolProfile } from './school-profile';

/*
 * The school's logo on the website's own origin (docs/ARCHITECTURE.md → Public website → Caching):
 * `/school-logo-<version>.png` (next.config.ts rewrites it to `app/school-logo/[version]`), the
 * bytes from the ERP's `GET /school/logo`. The browser never sees the ERP's address.
 *
 * One address per version, so it is cached for ever (`immutable`) — by the browser and by
 * Cloudflare, which caches static files only, this included. The website keeps the current
 * version's bytes in memory; a version the profile doesn't name is a 404 without asking the ERP
 * (a scanner trying addresses never reaches it). The ERP names the version its bytes are
 * (`X-Logo-Version`): bytes of another version are never served under this one.
 */

const VERSION = /^[A-Za-z0-9._-]{1,128}$/;

export type LogoAnswer = { kind: 'png'; png: Uint8Array } | { kind: 'not-found' } | { kind: 'unavailable' };

export interface LogoDeps {
  profile: (applicantIp: string | null) => Promise<Pick<SchoolProfile, 'logoVersion'>>;
  client: () => Pick<ErpClient, 'logo'>;
}

/** A logo server over `deps` (the ERP, or fakes in tests), keeping the last bytes it fetched. */
export function createLogoServer(deps: LogoDeps) {
  let held: ErpLogo | null = null;
  let pending: Promise<ErpLogo | null> | null = null;

  return async function serve(version: string, applicantIp: string | null): Promise<LogoAnswer> {
    if (!VERSION.test(version)) return { kind: 'not-found' };
    if (held?.version === version) return { kind: 'png', png: held.png };
    try {
      const { logoVersion } = await deps.profile(applicantIp);
      if (logoVersion !== version) return { kind: 'not-found' };
      pending ??= deps
        .client()
        .logo(applicantIp)
        .finally(() => {
          pending = null;
        });
      const fetched = await pending;
      if (!fetched) return { kind: 'not-found' };
      held = fetched;
      return fetched.version === version ? { kind: 'png', png: fetched.png } : { kind: 'not-found' };
    } catch (e) {
      if (isErpError(e)) return { kind: 'unavailable' };
      throw e;
    }
  };
}

let server: ReturnType<typeof createLogoServer> | null = null;

/** The process's logo server. */
export function serveSchoolLogo(version: string, applicantIp: string | null): Promise<LogoAnswer> {
  server ??= createLogoServer({ profile: getSchoolProfile, client: erp });
  return server(version, applicantIp);
}

/** The HTTP answer for a `LogoAnswer`. */
export function logoResponse(answer: LogoAnswer): Response {
  if (answer.kind === 'png') {
    return new Response(answer.png as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': String(answer.png.byteLength),
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
      },
    });
  }
  // Never cached: a version that isn't there yet may be there in a moment.
  return new Response(null, {
    status: answer.kind === 'not-found' ? 404 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}

import { debugRoutesAllowed } from '@/lib/error-tracking/debug-routes';

export const dynamic = 'force-dynamic';

/**
 * `GET /debug/errors/server-error` — break the website on purpose, to check error tracking end to
 * end (docs/ERROR_TRACKING.md → The debug routes). Only with `ERROR_TEST_ROUTES=1` on a `local` or
 * `dev` environment; anywhere else every address here is a plain 404. The browser side is checked
 * through the tunnel (`/error-reports`).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }): Promise<Response> {
  const { kind } = await params;
  if (!debugRoutesAllowed(process.env) || kind !== 'server-error') {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  throw new Error('Debug: a website server error on purpose');
}

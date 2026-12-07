import { ErrorCode } from '@school-erp/shared';
import { NextResponse } from 'next/server';
import { getSession } from '@/core/auth/session';
import { errorTrackingUser } from '@/lib/error-tracking/error-tracking';

/**
 * `GET /api/error-tracking/user` — who is signed in, for the browser's error events
 * (docs/ERROR_TRACKING.md): `{ id, roles }` (role keys) or `null`, never a name, email or IP. Asked
 * only when the browser reports an error, in a build with a DSN; in a build without one the address
 * answers 404 like any unknown one (NEXT_PUBLIC_SENTRY_DSN is inlined at build). Never cached.
 */
export async function GET() {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) {
    // The same answer as any unknown /api address (app/api/[...missing]).
    return NextResponse.json({ success: false, error: ErrorCode.NOT_FOUND }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  }
  return NextResponse.json(errorTrackingUser(await getSession()), { headers: { 'Cache-Control': 'private, no-store' } });
}

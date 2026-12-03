import { ErrorCode } from '@school-erp/shared';
import { notFound } from 'next/navigation';
import type { ApiResult } from '@/lib/types';

/**
 * A read the API refused as "no such record" for this viewer — gone, outside their scope, a bad id,
 * or their own application (G-6: never shown to them: 404, or 409 `OWN_APPLICATION`) — is the
 * not-found screen; anything else is the error screen.
 */
export function orNotFound<T>(res: ApiResult<T>, what: string): T {
  if (res.success === false && (res.status === 404 || res.status === 400 || res.error === ErrorCode.OWN_APPLICATION)) notFound();
  if (res.success !== true || !res.data) throw new Error(`${what} couldn't load (${res.success === false ? res.status : 'no data'})`);
  return res.data;
}

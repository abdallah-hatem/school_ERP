'use server';

import { DEBUG_ERROR_KINDS, debugErrorMethod, type DebugErrorKind } from '@school-erp/shared/error-tracking';
import { apiFetch } from '@/lib/api';
import { debugRoutesEnabled } from '@/lib/error-tracking/error-tracking';

/**
 * `GET` (or, for the job kinds, `POST`) `/__debug/errors/:kind` (docs/ERROR_TRACKING.md): asks the API to break on purpose and returns
 * only the status it answered. Refused here too when ERROR_TEST_ROUTES is off.
 */
export async function TRIGGER_API_ERROR(kind: DebugErrorKind): Promise<{ status: number }> {
  if (!debugRoutesEnabled(process.env) || !DEBUG_ERROR_KINDS.includes(kind)) return { status: 404 };
  const res = await apiFetch(`/__debug/errors/${kind}`, {
    method: debugErrorMethod(kind),
    cache: 'no-store',
    ignore401Redirect: true,
  });
  return { status: res.unauthorized ? 401 : res.status };
}

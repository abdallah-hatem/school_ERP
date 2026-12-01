'use client';

import type { SessionUser } from '@school-erp/shared';
import { useEffect } from 'react';
import { setErrorTrackingUser } from '@/lib/error-tracking-client';

/**
 * Puts the signed-in person on the browser's error events as `{ id, roles }` — their id and role
 * keys, never their name or email (docs/ERROR_TRACKING.md). Renders nothing; does nothing when
 * error tracking is off.
 */
export function ErrorTrackingUser({ user }: { user: SessionUser | null }) {
  const id = user?.id;
  const roles = user?.roles.map((r) => r.key).join(',');
  useEffect(() => {
    setErrorTrackingUser(id ? { id, roles: roles ? roles.split(',') : [] } : null);
  }, [id, roles]);
  return null;
}

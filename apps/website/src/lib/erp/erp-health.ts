import 'server-only';
import { erp, isErpError, type ErpClient } from './erp';

/*
 * `/health/erp`'s check: `GET /school` uncached, as the website's own read (no visitor IP), its
 * answer validated like every other. The result is kept for 10 s, so however often the address is
 * called (a monitor, a scanner) the ERP is asked at most every 10 s.
 */

export const ERP_HEALTH_HOLD_MS = 10_000;

export function createErpHealth(client: () => Pick<ErpClient, 'ping'>, now: () => number = Date.now) {
  let last: { ok: boolean; at: number } | null = null;
  let pending: Promise<boolean> | null = null;
  return async function check(): Promise<boolean> {
    if (last && now() - last.at < ERP_HEALTH_HOLD_MS) return last.ok;
    pending ??= client()
      .ping()
      .then(
        () => true,
        (e: unknown) => {
          if (isErpError(e)) return false;
          throw e;
        },
      )
      .then((ok) => {
        last = { ok, at: now() };
        return ok;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
}

let check: ReturnType<typeof createErpHealth> | null = null;

/** Whether the ERP answers the website now (held 10 s). */
export function erpHealth(): Promise<boolean> {
  check ??= createErpHealth(erp);
  return check();
}

import { SetMetadata } from '@nestjs/common';
import type { AuditServiceActor } from '@school-erp/shared';

/*
 * Service-key routes (docs/ARCHITECTURE.md → Public website and the internal service API): a third
 * kind of handler declaration beside `@Permission` / `@SignedIn` and `@Public`, for a server of
 * ours calling the API over the server's private network instead of a person with a session.
 * Here, in common/, because the global `JwtAuthGuard` must skip these routes; the check itself is
 * core/auth's `ServiceKeyGuard`.
 */

export const SERVICE_KEY_CALLER = 'serviceKey:caller';

/** Who may call with a key — today only the school's website. */
export type ServiceCaller = AuditServiceActor;

/** The only path each caller's routes may live under (checked by the guard and by the scan). */
export const SERVICE_KEY_ROUTE_PREFIX: Record<ServiceCaller, string> = {
  website: '/internal/website/v1/',
};

/**
 * The route is called by `caller`'s server with its key (`Authorization: Service <key>`), from the
 * private network — never by a browser with a session. Only on routes under the caller's prefix
 * (`/internal/website/v1/` for the website); exactly one declaration per handler, so a route can't
 * take both a session and the key.
 *
 * @example @Get('jobs') @ServiceKey('website') list() {}
 */
export const ServiceKey = (caller: ServiceCaller) => SetMetadata(SERVICE_KEY_CALLER, caller);

/** The caller a handler (or, failing that, its controller) declared with `@ServiceKey`. */
export function serviceKeyCallerOf(
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- any route handler
  handler: Function,
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- its controller class
  controller?: Function,
): ServiceCaller | undefined {
  const own = Reflect.getMetadata(SERVICE_KEY_CALLER, handler) as ServiceCaller | undefined;
  if (own) return own;
  return controller
    ? (Reflect.getMetadata(SERVICE_KEY_CALLER, controller) as ServiceCaller | undefined)
    : undefined;
}

/** What `ServiceKeyGuard` puts on a request whose key it accepted: who is calling. */
export interface ServiceKeyRequest {
  serviceCaller?: ServiceCaller;
}

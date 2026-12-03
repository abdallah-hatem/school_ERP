import { NotFoundException } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';

/*
 * The internal listener (docs/ARCHITECTURE.md → Public website and the internal service API): a
 * second HTTP server on its own port (`INTERNAL_PORT`) over the same Express app. No proxy is ever
 * configured to route to it and it is never published on the host: the website reaches it by
 * container name on the Docker network. `@ServiceKey` routes exist only there; on it nothing else
 * exists. Each request it receives is marked here, so the guards know which listener it came in on.
 */

const INTERNAL_LISTENER = Symbol('internalListener');

/** Marks a request as received by the internal listener (done by that server, before Express). */
export function markInternalListener(req: IncomingMessage): void {
  (req as unknown as Record<symbol, boolean>)[INTERNAL_LISTENER] = true;
}

/** Whether the request came in on the internal listener (never settable by a header or path). */
export function isInternalListener(req: object): boolean {
  return (req as Record<symbol, unknown>)[INTERNAL_LISTENER] === true;
}

/**
 * The same 404 as a route that doesn't exist: Nest's own not-found handler throws exactly this
 * (`Cannot <METHOD> <originalUrl>`), and the exceptions filter renders both the same way.
 */
export function routeNotFound(req: { method?: string; originalUrl?: string; url?: string }): NotFoundException {
  return new NotFoundException(`Cannot ${req.method ?? 'GET'} ${req.originalUrl ?? req.url ?? '/'}`);
}

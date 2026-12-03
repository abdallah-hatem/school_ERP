import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { ErrorCode } from '@school-erp/shared';
import type { Request } from 'express';
import {
  SERVICE_KEY_ROUTE_PREFIX,
  serviceKeyCallerOf,
  type ServiceCaller,
  type ServiceKeyRequest,
} from '../../../common/decorators/service-key.decorator';
import { CodedException } from '../../../common/errors/coded.exception';
import { isInternalListener, routeNotFound } from '../../../common/security/internal-listener';
import { serviceKeyFrom, serviceKeyRefusal, underPrefix, type ServiceKeyRefusal } from './service-key.pure';
import { SERVICE_KEY_PEER, SERVICE_KEYS, type PeerOf, type ServiceKeysByCaller } from './service-key.tokens';

/*
 * Service keys (docs/ARCHITECTURE.md → Public website and the internal service API). Two guards,
 * one per listener, so each runs where it should:
 *
 * - `ServiceKeyGuard` — the **first** global guard, acting only on requests that came in on the
 *   internal listener (`INTERNAL_PORT`): there only `@ServiceKey` routes exist (anything else →
 *   the 404 of a route that doesn't exist), and they pass only from a private socket peer, with no
 *   proxy forwarding header, carrying the current or next key — else 401 `SERVICE_KEY_INVALID`,
 *   one answer for every cause, the cause logged (WARN), never the key. It runs before the
 *   rate limits so the website bucket (T9) can trust `X-Applicant-Ip` only on a request whose key
 *   already passed.
 * - `PublicServiceKeyGuard` — after `JwtAuthGuard` and `RateLimitGuard`, so nothing here runs
 *   before a public caller is counted: a `@ServiceKey` route reached on the public listener → 404
 *   (it doesn't exist there, whatever key is sent); a `Service` key on any other route → the plain
 *   401 `UNAUTHORIZED` of any bad credential, logged at debug only (no log flooding).
 *
 * Outside HTTP a `@ServiceKey` handler is refused (closed by default).
 */

@Injectable()
export class ServiceKeyGuard implements CanActivate {
  private readonly logger = new Logger('ServiceKey');

  constructor(
    @Inject(SERVICE_KEYS) private readonly keys: ServiceKeysByCaller,
    @Inject(SERVICE_KEY_PEER) private readonly peerOf: PeerOf,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const caller = serviceKeyCallerOf(context.getHandler(), context.getClass());
    if (context.getType() !== 'http') {
      if (caller) throw new UnauthorizedException();
      return true;
    }
    const req = context.switchToHttp().getRequest<Request & ServiceKeyRequest>();
    if (!isInternalListener(req)) return true;

    // The internal listener serves nothing but service-key routes.
    if (!caller) throw routeNotFound(req);
    const keys = this.keys[caller];
    // No key here: this deployment has no website, the route doesn't exist.
    if (!keys) throw routeNotFound(req);
    // A @ServiceKey route outside its caller's prefix is a mistake the scan fails on; closed here too.
    if (!underPrefix(routePathOf(context), SERVICE_KEY_ROUTE_PREFIX[caller])) {
      this.refuse(req, 'not-a-service-route');
    }
    const refusal = serviceKeyRefusal(
      { authorization: req.headers.authorization, headers: req.headers, peer: this.peerOf(req) },
      keys,
    );
    if (refusal) this.refuse(req, refusal);
    req.serviceCaller = caller satisfies ServiceCaller;
    return true;
  }

  private refuse(req: Request, cause: ServiceKeyRefusal): never {
    // The cause and where from — never the Authorization header or the key.
    this.logger.warn(
      `${req.method} ${req.path} refused (${cause}) from ${this.peerOf(req) ?? 'unknown peer'}`,
    );
    throw new CodedException(HttpStatus.UNAUTHORIZED, ErrorCode.SERVICE_KEY_INVALID);
  }
}

@Injectable()
export class PublicServiceKeyGuard implements CanActivate {
  private readonly logger = new Logger('ServiceKey');

  canActivate(context: ExecutionContext): boolean {
    const caller = serviceKeyCallerOf(context.getHandler(), context.getClass());
    if (context.getType() !== 'http') {
      if (caller) throw new UnauthorizedException();
      return true;
    }
    const req = context.switchToHttp().getRequest<Request>();
    if (isInternalListener(req)) return true;
    // Service-key routes don't exist on the public listener, with or without a key.
    if (caller) throw routeNotFound(req);
    if (serviceKeyFrom(req.headers.authorization) !== null) {
      this.logger.debug(`${req.method} ${req.path}: a service key on a public route`);
      throw new UnauthorizedException();
    }
    return true;
  }
}

/** The route as declared (`/internal/website/v1/jobs/:publicId`): controller path + handler path. */
function routePathOf(context: ExecutionContext): string {
  const base = String(Reflect.getMetadata(PATH_METADATA, context.getClass()) ?? '');
  const own = String(Reflect.getMetadata(PATH_METADATA, context.getHandler()) ?? '');
  return `/${[base, own]
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/')}`;
}

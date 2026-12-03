import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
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
import { serviceKeyFrom, serviceKeyRefusal, underPrefix, type ServiceKeyRefusal } from './service-key.pure';
import { SERVICE_KEY_PEER, SERVICE_KEYS, type PeerOf, type ServiceKeysByCaller } from './service-key.tokens';

/**
 * The service-key check (docs/ARCHITECTURE.md → Public website and the internal service API),
 * registered as the first `APP_GUARD`, before `JwtAuthGuard` (which skips `@ServiceKey` routes):
 *
 * - a `@ServiceKey(caller)` route on a deployment without that caller's key → 404, as if the route
 *   didn't exist (no website here);
 * - otherwise it passes only from a private socket peer, with no proxy forwarding header, carrying
 *   `Authorization: Service <key>` with the current or the next key — else 401
 *   `SERVICE_KEY_INVALID`, the same answer for every cause (a session cookie included: it isn't
 *   looked at). The cause is logged, never the key. A passed request carries `serviceCaller`, which
 *   the permission guard and the audit log read;
 * - any other route sent a `Service` key → the same 401 (the key isn't a session).
 */
@Injectable()
export class ServiceKeyGuard implements CanActivate {
  private readonly logger = new Logger('ServiceKey');

  constructor(
    @Inject(SERVICE_KEYS) private readonly keys: ServiceKeysByCaller,
    @Inject(SERVICE_KEY_PEER) private readonly peerOf: PeerOf,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<Request & ServiceKeyRequest>();
    const caller = serviceKeyCallerOf(context.getHandler(), context.getClass());

    if (!caller) {
      if (serviceKeyFrom(req.headers.authorization) !== null) this.refuse(req, 'not-a-service-route');
      return true;
    }

    const keys = this.keys[caller];
    if (!keys) throw new NotFoundException(`Cannot ${req.method} ${req.path}`);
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

/** The route as declared (`/internal/website/v1/jobs/:publicId`): controller path + handler path. */
function routePathOf(context: ExecutionContext): string {
  const base = String(Reflect.getMetadata(PATH_METADATA, context.getClass()) ?? '');
  const own = String(Reflect.getMetadata(PATH_METADATA, context.getHandler()) ?? '');
  return `/${[base, own]
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/')}`;
}

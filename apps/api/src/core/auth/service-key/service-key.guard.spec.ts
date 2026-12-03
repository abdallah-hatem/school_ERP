import { Controller, Get, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { ErrorCode } from '@school-erp/shared';
import type { IncomingMessage } from 'node:http';
import { ServiceKey } from '../../../common/decorators/service-key.decorator';
import { CodedException } from '../../../common/errors/coded.exception';
import { markInternalListener } from '../../../common/security/internal-listener';
import { PublicServiceKeyGuard, ServiceKeyGuard } from './service-key.guard';
import { socketPeer, type ServiceKeysByCaller } from './service-key.tokens';

/* The service-key guards (recruitment plan T8): edge cases E44–E47, per listener, with fake requests. */

const K1 = 'Zk3n0q9Vt1x2Ww8Jr6yLp4Hs7Ua5Bc0Dd2Ee4Ff6Gg8Hh0Ii2Jj4Kk6Ll8Mm0Nn2Oo4Pp6Qq8Rr0Ss2Tt4Uu6V';
const K2 = 'Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2Yz3Ab4Cd5Ef6Gh7Ij8Kl9Mn0Op1Qr2St3Uv4Wx5Yz6Ab7Cd8E';

@Controller('internal/website/v1')
class WebsiteController {
  @Get('jobs') @ServiceKey('website') jobs(): void {}
}

@Controller('hr/employees')
class EmployeesController {
  @Get() list(): void {}
  // Misplaced on purpose: the scan fails CI on it; the guard refuses it too.
  @Get('feed') @ServiceKey('website') feed(): void {}
}

interface FakeRequest {
  method: string;
  path: string;
  originalUrl: string;
  headers: Record<string, string>;
  peer: string;
  serviceCaller?: string;
}

function contextFor(controller: object, handler: string, req: FakeRequest, type = 'http'): ExecutionContext {
  const proto = (controller as { prototype: Record<string, unknown> }).prototype;
  return {
    getType: () => type,
    getHandler: () => proto[handler],
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

/** A request on the public listener. */
const publicRequest = (over: Partial<FakeRequest> = {}): FakeRequest => ({
  method: 'GET',
  path: '/internal/website/v1/jobs',
  originalUrl: '/internal/website/v1/jobs?page=1',
  headers: { authorization: `Service ${K1}` },
  peer: '172.18.0.7',
  ...over,
});

/** The same request, received by the internal listener. */
const internalRequest = (over: Partial<FakeRequest> = {}): FakeRequest => {
  const req = publicRequest(over);
  markInternalListener(req as unknown as IncomingMessage);
  return req;
};

/** Runs the guard and expects the internal listener's one refusal: 401 SERVICE_KEY_INVALID. */
function expectRefused(run: () => unknown): void {
  let thrown: unknown;
  try {
    run();
  } catch (e) {
    thrown = e;
  }
  expect(thrown).toBeInstanceOf(CodedException);
  expect((thrown as CodedException).getStatus()).toBe(401);
  expect((thrown as CodedException).code).toBe(ErrorCode.SERVICE_KEY_INVALID);
}

/** Runs the guard and expects the 404 of a route that doesn't exist — Nest's own message. */
function expectNoSuchRoute(run: () => unknown, req: FakeRequest): void {
  let thrown: unknown;
  try {
    run();
  } catch (e) {
    thrown = e;
  }
  expect(thrown).toBeInstanceOf(NotFoundException);
  expect((thrown as NotFoundException).message).toBe(`Cannot ${req.method} ${req.originalUrl}`);
}

describe('ServiceKeyGuard (the internal listener)', () => {
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const guardWith = (website: ServiceKeysByCaller['website']) =>
    new ServiceKeyGuard({ website }, (req) => (req as unknown as FakeRequest).peer);
  const guard = guardWith({ current: K1, next: null });

  beforeEach(() => warn.mockClear());

  it('scenario 32(g) — the key from a private address passes and marks the caller', () => {
    const req = internalRequest();
    expect(guard.canActivate(contextFor(WebsiteController, 'jobs', req))).toBe(true);
    expect(req.serviceCaller).toBe('website');
  });

  it('leaves the public listener to the public guard (nothing marked)', () => {
    const req = publicRequest();
    expect(guard.canActivate(contextFor(WebsiteController, 'jobs', req))).toBe(true);
    expect(req.serviceCaller).toBeUndefined();
  });

  it('E44 — no key set on this deployment → the 404 of a route that doesn’t exist, whatever is sent', () => {
    const none = guardWith(null);
    for (const req of [internalRequest(), internalRequest({ headers: {} })]) {
      expectNoSuchRoute(() => none.canActivate(contextFor(WebsiteController, 'jobs', req)), req);
    }
  });

  it('only service-key routes exist on the internal listener: anything else → 404', () => {
    const req = internalRequest({ path: '/hr/employees', originalUrl: '/hr/employees' });
    expectNoSuchRoute(() => guard.canActivate(contextFor(EmployeesController, 'list', req)), req);
  });

  it('E45 — wrong key, X-Forwarded-For, a public peer, no key → the same 401, the cause logged, never the key', () => {
    const cases: [Partial<FakeRequest>, string][] = [
      [{ headers: { authorization: 'Service wrong-key' } }, 'wrong'],
      [{ headers: { authorization: `Service ${K1}`, 'x-forwarded-for': '41.234.12.9' } }, 'forwarded'],
      [{ peer: '41.234.12.9' }, 'public-peer'],
      [{ headers: {} }, 'missing'],
    ];
    for (const [over, cause] of cases) {
      const req = internalRequest(over);
      expectRefused(() => guard.canActivate(contextFor(WebsiteController, 'jobs', req)));
      expect(req.serviceCaller).toBeUndefined();
      const logged = String(warn.mock.calls.at(-1)?.[0]);
      expect(logged).toContain(`(${cause})`);
      expect(logged).not.toContain(K1);
      expect(logged).not.toContain('wrong-key');
    }
  });

  it('E46 — during rotation both keys pass; after step 3 the old one is refused', () => {
    const rotating = guardWith({ current: K1, next: K2 });
    for (const key of [K1, K2]) {
      const req = internalRequest({ headers: { authorization: `Service ${key}` } });
      expect(rotating.canActivate(contextFor(WebsiteController, 'jobs', req))).toBe(true);
    }
    const rotated = guardWith({ current: K2, next: null });
    const withK2 = internalRequest({ headers: { authorization: `Service ${K2}` } });
    expect(rotated.canActivate(contextFor(WebsiteController, 'jobs', withK2))).toBe(true);
    expectRefused(() => rotated.canActivate(contextFor(WebsiteController, 'jobs', internalRequest())));
  });

  it('E47 — a session cookie on an internal route → 401 (only the key counts)', () => {
    const req = internalRequest({ headers: { cookie: 'erp_access=eyJhbGciOi' } });
    expectRefused(() => guard.canActivate(contextFor(WebsiteController, 'jobs', req)));
  });

  it('a @ServiceKey route outside /internal/website/v1/ is refused even with the right key', () => {
    const req = internalRequest({ path: '/hr/employees/feed', originalUrl: '/hr/employees/feed' });
    expectRefused(() => guard.canActivate(contextFor(EmployeesController, 'feed', req)));
  });

  it('fails closed for a @ServiceKey handler outside HTTP; other handlers are left alone', () => {
    expect(() => guard.canActivate(contextFor(WebsiteController, 'jobs', internalRequest(), 'rpc'))).toThrow(
      UnauthorizedException,
    );
    expect(guard.canActivate(contextFor(EmployeesController, 'list', publicRequest(), 'rpc'))).toBe(true);
  });
});

describe('PublicServiceKeyGuard (the public listener)', () => {
  const debug = jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const guard = new PublicServiceKeyGuard();

  beforeEach(() => {
    debug.mockClear();
    warn.mockClear();
  });

  it('a service-key route doesn’t exist on the public listener: 404 even with the right key', () => {
    for (const req of [publicRequest(), publicRequest({ headers: {} })]) {
      expectNoSuchRoute(() => guard.canActivate(contextFor(WebsiteController, 'jobs', req)), req);
    }
  });

  it('E47 — the key on /hr/employees → the plain 401 of any bad credential, logged at debug only', () => {
    const req = publicRequest({ path: '/hr/employees', originalUrl: '/hr/employees' });
    let thrown: unknown;
    try {
      guard.canActivate(contextFor(EmployeesController, 'list', req));
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(UnauthorizedException);
    expect(thrown).not.toBeInstanceOf(CodedException);
    expect(warn).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledTimes(1);
    expect(String(debug.mock.calls[0]?.[0])).not.toContain(K1);
  });

  it('a session request without a key passes; the internal listener is left to the other guard', () => {
    const session = publicRequest({ path: '/hr/employees', headers: { authorization: 'Bearer eyJ' } });
    expect(guard.canActivate(contextFor(EmployeesController, 'list', session))).toBe(true);
    expect(guard.canActivate(contextFor(WebsiteController, 'jobs', internalRequest()))).toBe(true);
  });

  it('fails closed for a @ServiceKey handler outside HTTP', () => {
    expect(() => guard.canActivate(contextFor(WebsiteController, 'jobs', publicRequest(), 'rpc'))).toThrow(
      UnauthorizedException,
    );
  });
});

describe('socketPeer — the TCP socket’s address, never what a caller can write', () => {
  it('ignores req.ip (X-Forwarded-For through trust proxy) and the forwarding headers', () => {
    const req = {
      ip: '41.234.12.9',
      ips: ['41.234.12.9'],
      headers: { 'x-forwarded-for': '10.0.0.5', 'x-real-ip': '127.0.0.1', 'cf-connecting-ip': '127.0.0.1' },
      socket: { remoteAddress: '203.0.113.7' },
    };
    expect(socketPeer(req as never)).toBe('203.0.113.7');
  });

  it('no socket → no peer (not private)', () => {
    expect(socketPeer({ ip: '127.0.0.1', headers: {} } as never)).toBeUndefined();
  });
});

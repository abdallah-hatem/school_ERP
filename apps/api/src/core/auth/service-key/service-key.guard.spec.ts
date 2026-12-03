import { Controller, Get, Logger, NotFoundException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { ErrorCode } from '@school-erp/shared';
import { ServiceKey } from '../../../common/decorators/service-key.decorator';
import { CodedException } from '../../../common/errors/coded.exception';
import { ServiceKeyGuard } from './service-key.guard';
import type { ServiceKeysByCaller } from './service-key.tokens';

/* ServiceKeyGuard (recruitment plan T8): edge cases E44–E47 at the guard, with fake requests. */

const K1 = 'k1-'.repeat(16);
const K2 = 'k2-'.repeat(16);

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
  headers: Record<string, string>;
  peer: string;
  serviceCaller?: string;
}

function contextFor(controller: object, handler: string, req: FakeRequest): ExecutionContext {
  const proto = (controller as { prototype: Record<string, unknown> }).prototype;
  return {
    getType: () => 'http',
    getHandler: () => proto[handler],
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

const request = (over: Partial<FakeRequest> = {}): FakeRequest => ({
  method: 'GET',
  path: '/internal/website/v1/jobs',
  headers: { authorization: `Service ${K1}` },
  peer: '172.18.0.7',
  ...over,
});

/** Runs the guard and expects the one refusal: 401 SERVICE_KEY_INVALID. */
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

describe('ServiceKeyGuard', () => {
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const guardWith = (website: ServiceKeysByCaller['website']) =>
    new ServiceKeyGuard({ website }, (req) => (req as unknown as FakeRequest).peer);
  const guard = guardWith({ current: K1, next: null });

  beforeEach(() => warn.mockClear());

  it('scenario 32(g) — the key from a private address passes and marks the caller', () => {
    const req = request();
    expect(guard.canActivate(contextFor(WebsiteController, 'jobs', req))).toBe(true);
    expect(req.serviceCaller).toBe('website');
  });

  it('E44 — no key set on this deployment → 404 on every internal route, whatever is sent', () => {
    const none = guardWith(null);
    expect(() => none.canActivate(contextFor(WebsiteController, 'jobs', request()))).toThrow(
      NotFoundException,
    );
    expect(() =>
      none.canActivate(contextFor(WebsiteController, 'jobs', request({ headers: {} }))),
    ).toThrow(NotFoundException);
  });

  it('E45 — wrong key, X-Forwarded-For, a public peer → the same 401, the cause logged, never the key', () => {
    const cases: [Partial<FakeRequest>, string][] = [
      [{ headers: { authorization: 'Service wrong-key' } }, 'wrong'],
      [{ headers: { authorization: `Service ${K1}`, 'x-forwarded-for': '41.234.12.9' } }, 'forwarded'],
      [{ peer: '41.234.12.9' }, 'public-peer'],
      [{ headers: {} }, 'missing'],
    ];
    for (const [over, cause] of cases) {
      const req = request(over);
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
      const req = request({ headers: { authorization: `Service ${key}` } });
      expect(rotating.canActivate(contextFor(WebsiteController, 'jobs', req))).toBe(true);
    }
    const rotated = guardWith({ current: K2, next: null });
    expect(
      rotated.canActivate(
        contextFor(WebsiteController, 'jobs', request({ headers: { authorization: `Service ${K2}` } })),
      ),
    ).toBe(true);
    expectRefused(() => rotated.canActivate(contextFor(WebsiteController, 'jobs', request())));
  });

  it('E47 — a session cookie on an internal route → 401 (only the key counts)', () => {
    const req = request({ headers: { cookie: 'erp_access=eyJhbGciOi' } });
    expectRefused(() => guard.canActivate(contextFor(WebsiteController, 'jobs', req)));
  });

  it('E47 — the key on /hr/employees → 401 (it isn’t a session); no key there → left to the session guards', () => {
    const withKey = request({ path: '/hr/employees' });
    expectRefused(() => guard.canActivate(contextFor(EmployeesController, 'list', withKey)));
    expect(String(warn.mock.calls.at(-1)?.[0])).toContain('(not-a-service-route)');
    const session = request({ path: '/hr/employees', headers: { authorization: 'Bearer eyJ' } });
    expect(guard.canActivate(contextFor(EmployeesController, 'list', session))).toBe(true);
    expect(session.serviceCaller).toBeUndefined();
  });

  it('a @ServiceKey route outside /internal/website/v1/ is refused even with the right key', () => {
    const req = request({ path: '/hr/employees/feed' });
    expectRefused(() => guard.canActivate(contextFor(EmployeesController, 'feed', req)));
  });
});

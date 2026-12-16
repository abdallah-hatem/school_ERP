import { join } from 'node:path';
import {
  Controller,
  Get,
  Header,
  Post,
  StreamableFile,
  UseGuards,
  UseInterceptors,
  type CanActivate,
  type NestInterceptor,
} from '@nestjs/common';
import { GUARDS_METADATA, HEADERS_METADATA, INTERCEPTORS_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { serviceKeyCallerOf } from '../decorators/service-key.decorator';
import { IS_PUBLIC_KEY, Public } from '../decorators/public.decorator';
import {
  controllerSources,
  handlerTypes,
  handlerSource,
  routeHandlers,
  type ControllerClass,
  type RouteHandler,
} from '../testing/controller-scan';
import { RATE_LIMIT_ROUTE, RateLimit, type RouteRateLimitMeta } from './rate-limit.decorator';

/*
 * S11 (docs/CONVENTIONS.md → Security): an endpoint that signs in, changes a password, exports or
 * uploads carries `@RateLimit('auth' | 'heavy')`. This scan finds them by what they are, not by a
 * list someone has to remember:
 *   - sign-in / password: a path segment that is `login` or `sign-in`, or contains `password` (not
 *     `unlock-sign-in`: an admin acting on another account, not a sign-in attempt);
 *   - upload: an interceptor or guard whose class name contains `Upload`, or an `@UploadedFile(s)`;
 *   - export: a handler that answers a file — what it really returns (the type checker's view, so a
 *     service call that hands back a `StreamableFile` counts, declared or not) is a `StreamableFile`,
 *     a `Buffer` or a stream; or its body builds one (`xlsxFile(`, `new StreamableFile(`); or it sets
 *     `Content-Disposition` (`@Header`);
 *   - sign-in surface: every `@Public` route of an auth controller (`core/auth/`, or a class named
 *     `…AuthController`) — today login and refresh, tomorrow an OTP, a reset or a magic link.
 *     `unlock-sign-in` stays out: it is signed in, an admin acting on another account.
 * A `@ServiceKey` route is exempt: the guard counts it in the `website` bucket alone, by applicant.
 * The few file responses that aren't exports are listed below, each with its reason.
 */

const SRC = join(__dirname, '..', '..');
const TSCONFIG = join(SRC, '..', 'tsconfig.json');
const FILE_TYPE = /\b(StreamableFile|Buffer|Readable|ReadStream)\b/;

/** Routes that answer a file but aren't an export: `route without the (Class.method)` → reason. */
const NOT_EXPORTS: Record<string, string> = {
  'GET /files/logo/:name': 'the stored logo — a public, cached read of one small file, not a generated export',
  'GET /files/app-icon/:name': 'an app icon drawn once and kept on disk, cached for a year — a public read',
  'GET /files/:folder/:name': 'one stored upload opened by its record’s viewer — a read of a kept file, not generated',
};

type Kind = 'sign-in or password' | 'public auth route' | 'upload' | 'export';

interface Scanned {
  route: string;
  kinds: Kind[];
  limit: RouteRateLimitMeta['bucket'] | null;
  serviceKey: boolean;
}

const routeOnly = (route: string) => route.replace(/ \(.*\)$/, '');
const classNames = (list: unknown[] | undefined) =>
  (list ?? []).map((x) => (typeof x === 'function' ? x.name : ((x as object)?.constructor?.name ?? '')));

function kindsOf(h: RouteHandler, file: string | undefined, types: Map<string, string>): Kind[] {
  const kinds: Kind[] = [];
  if (h.path.split('/').some((segment) => /^(login|sign-?in)$|password/i.test(segment))) kinds.push('sign-in or password');
  const authController = /\/core\/auth\//.test(file ?? '') || /Auth\w*Controller$/.test(h.controller.name);
  const isPublic = Reflect.getMetadata(IS_PUBLIC_KEY, h.handler) === true || Reflect.getMetadata(IS_PUBLIC_KEY, h.controller) === true;
  if (authController && isPublic) kinds.push('public auth route');

  const withUpload = [
    ...classNames(Reflect.getMetadata(INTERCEPTORS_METADATA, h.handler) as unknown[]),
    ...classNames(Reflect.getMetadata(INTERCEPTORS_METADATA, h.controller) as unknown[]),
    ...classNames(Reflect.getMetadata(GUARDS_METADATA, h.handler) as unknown[]),
    ...classNames(Reflect.getMetadata(GUARDS_METADATA, h.controller) as unknown[]),
  ].some((name) => /Upload/.test(name));
  const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, h.controller, h.name) ?? {}) as Record<string, unknown>;
  const fileArg = Object.keys(args).some((key) =>
    [RouteParamtypes.FILE, RouteParamtypes.FILES].includes(Number(key.split(':')[0])),
  );
  if (withUpload || fileArg) kinds.push('upload');

  if (!(routeOnly(h.route) in NOT_EXPORTS)) {
    const { returnType, body } = file ? handlerSource(file, h.controller.name, h.name) : { returnType: '', body: '' };
    const returned = types.get(`${h.controller.name}.${h.name}`) ?? returnType;
    const headers = (Reflect.getMetadata(HEADERS_METADATA, h.handler) ?? []) as { name: string }[];
    if (
      FILE_TYPE.test(returned) ||
      FILE_TYPE.test(returnType) ||
      /\bxlsxFile\(|new StreamableFile\(|Content-Disposition/i.test(body) ||
      headers.some((x) => /^content-disposition$/i.test(x.name))
    ) {
      kinds.push('export');
    }
  }
  return kinds;
}

function scan(sources: Map<ControllerClass, string>): Scanned[] {
  const types = new Map([...handlerTypes([...new Set(sources.values())], TSCONFIG)].map(([k, v]) => [k, v.returns]));
  return routeHandlers([...sources.keys()]).map((h) => {
    const meta = (Reflect.getMetadata(RATE_LIMIT_ROUTE, h.handler) ??
      Reflect.getMetadata(RATE_LIMIT_ROUTE, h.controller)) as RouteRateLimitMeta | undefined;
    return {
      route: h.route,
      kinds: kindsOf(h, sources.get(h.controller), types),
      limit: meta?.bucket ?? null,
      serviceKey: serviceKeyCallerOf(h.handler, h.controller) !== undefined,
    };
  });
}

/** The routes that must carry `@RateLimit` and don't, with what they are. */
const unlimited = (scanned: Scanned[]) =>
  scanned.filter((s) => s.kinds.length > 0 && !s.serviceKey && s.limit === null).map((s) => `${s.route}: ${s.kinds.join(', ')}`);

describe('sign-in, password, export and upload endpoints are rate-limited (S11)', () => {
  const scanned = scan(controllerSources(SRC));

  it('finds them', () => {
    expect(scanned.filter((s) => s.kinds.includes('upload')).length).toBeGreaterThanOrEqual(4);
    expect(scanned.filter((s) => s.kinds.includes('export')).length).toBeGreaterThanOrEqual(3);
    expect(scanned.filter((s) => s.kinds.includes('sign-in or password')).length).toBeGreaterThanOrEqual(3);
    expect(scanned.filter((s) => s.kinds.includes('public auth route')).map((s) => routeOnly(s.route)).sort()).toEqual([
      'POST /auth/login',
      'POST /auth/logout',
      'POST /auth/refresh',
    ]);
    // An admin unlocking someone's sign-in is not a sign-in attempt (it is signed in, and limited by its permission).
    expect(scanned.find((s) => s.route.startsWith('POST /users/:id/unlock-sign-in'))?.kinds).toEqual([]);
  });

  it('every one carries @RateLimit', () => {
    expect(unlimited(scanned)).toEqual([]);
  });

  it('sign-in and password routes use the auth bucket (counted by account, not by IP alone)', () => {
    const wrong = scanned
      .filter((s) => s.kinds.includes('sign-in or password') && s.limit !== null && s.limit !== 'auth')
      .map((s) => `${s.route}: ${s.limit}`);
    expect(wrong).toEqual([]);
  });

  it('the rate-limited routes are these (removing a limit changes this test)', () => {
    expect(scanned.filter((s) => s.limit !== null).map((s) => `${routeOnly(s.route)} → ${s.limit}`).sort()).toEqual(
      [
        'GET /accounting/payroll/:month/export → heavy',
        'GET /hr/payroll-runs/:id/bank-sheet → heavy',
        'GET /hr/payroll-runs/:id/cash-list/export → heavy',
        'POST /account/password → auth',
        'POST /auth/login → auth',
        'POST /auth/logout → refresh',
        'POST /auth/refresh → refresh',
        'POST /hr/contracts/:id/copies → heavy',
        'POST /hr/contracts/:id/files → heavy',
        'POST /hr/contracts/:id/signed-copy → heavy',
        'POST /hr/employees/:id/photo → heavy',
        'POST /settings/school/logo → heavy',
        'POST /users/:id/password → auth',
      ].sort(),
    );
  });

  it('every file response that isn’t an export still exists (a stale reason fails)', () => {
    const routes = new Set(scanned.map((s) => routeOnly(s.route)));
    expect(Object.keys(NOT_EXPORTS).filter((r) => !routes.has(r))).toEqual([]);
  });

  it('the scan itself: catches each kind, and passes a limited one and a service-key one', () => {
    class UploadInterceptorProbe implements NestInterceptor {
      intercept(): never {
        throw new Error('not run');
      }
    }
    class SubmissionUploadGuardProbe implements CanActivate {
      canActivate(): boolean {
        return true;
      }
    }
    @Controller('probe')
    class ProbeController {
      @Post('login') login(): void {}
      @Post(':id/unlock-sign-in') unlock(): void {}
      @Post('me/password') @RateLimit('heavy') password(): void {}
      @Post('photo') @UseInterceptors(UploadInterceptorProbe) photo(): void {}
      @Post('cv') @UseGuards(SubmissionUploadGuardProbe) cv(): void {}
      @Post('photo-limited') @RateLimit('heavy') @UseInterceptors(UploadInterceptorProbe) limited(): void {}
      @Get('list') list(): void {}
    }
    const found = scan(new Map([[ProbeController, __filename]]));
    expect(unlimited(found)).toEqual([
      'POST /probe/login (ProbeController.login): sign-in or password',
      'POST /probe/photo (ProbeController.photo): upload',
      'POST /probe/cv (ProbeController.cv): upload',
    ]);
    expect(found.find((s) => s.route.includes('.password'))?.limit).toBe('heavy');
  });

  it('the scan itself: a handler answering a file is an export, read from its source', () => {
    const found = scan(new Map([[ExportProbeController, __filename]]));
    expect(found.map((s) => [routeOnly(s.route), s.kinds])).toEqual([
      ['GET /probe-export/sheet', ['export']],
      ['GET /probe-export/built', ['export']],
      ['GET /probe-export/inferred', ['export']],
      ['GET /probe-export/csv', ['export']],
      ['GET /probe-export/json', []],
    ]);
  });

  it('the scan itself: every @Public route of an auth controller needs a limit, whatever its path', () => {
    const found = scan(new Map([[ProbeAuthController, __filename]]));
    expect(unlimited(found)).toEqual(['POST /probe-auth/otp/verify (ProbeAuthController.verify): public auth route']);
  });
});

// Read from this file's source by the scan, like a controller (top level: the scan reads classes
// declared at the top of a file).
@Controller('probe-export')
class ExportProbeController {
  @Get('sheet') sheet(): Promise<StreamableFile> {
    return Promise.resolve(new StreamableFile(Buffer.from('x')));
  }
  @Get('built') built() {
    return new StreamableFile(Buffer.from('x'));
  }
  // No declared type, no `new StreamableFile` here: the file comes from a call (as from a service).
  @Get('inferred') inferred() {
    return this.render();
  }
  @Get('csv') @Header('Content-Disposition', 'attachment; filename="x.csv"') csv(): string {
    return 'a,b';
  }
  @Get('json') json(): { rows: number } {
    return { rows: 0 };
  }
  private render(): Promise<StreamableFile> {
    return Promise.resolve(new StreamableFile(Buffer.from('x')));
  }
}

@Controller('probe-auth')
class ProbeAuthController {
  @Public() @Post('otp/verify') verify(): void {}
  @Public() @Post('otp/limited') @RateLimit('auth', () => ({ kind: 'email', email: 'x' })) limited(): void {}
  @Post('logout') signedIn(): void {}
}

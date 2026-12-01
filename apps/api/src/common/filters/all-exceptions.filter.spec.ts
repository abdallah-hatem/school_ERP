import { ArgumentsHost, BadRequestException, HttpStatus, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { ErrorCode } from '@school-erp/shared';
import { CodedException } from '../errors/coded.exception';
import {
  initErrorTracking,
  registerErrorUserRoles,
  resetErrorTracking,
  ROLES_LOOKUP_TIMEOUT_MS,
  type ErrorTrackingSdk,
} from '../error-tracking';
import { translateError } from '../i18n/i18n';
import { AllExceptionsFilter } from './all-exceptions.filter';

function run(
  exception: unknown,
  nodeEnv = 'development',
  lang = 'en',
  extraHeaders: Record<string, string> = {},
  request: Record<string, unknown> = {},
) {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({
        method: 'GET',
        url: '/x',
        headers: { 'accept-language': lang, ...extraHeaders },
        ...request,
      }),
    }),
  } as unknown as ArgumentsHost;
  const config = { get: jest.fn().mockReturnValue(nodeEnv) } as unknown as ConfigService;
  new AllExceptionsFilter(config).catch(exception, host);
  return { status: status.mock.calls[0]?.[0] as number, body: json.mock.calls[0]?.[0] };
}

describe('AllExceptionsFilter', () => {
  it('Accept-Language wins over the lang cookie for the message', () => {
    const exception = new CodedException(HttpStatus.CONFLICT, ErrorCode.PAYROLL_APPROVED);
    const en = run(exception, 'development', 'en', { cookie: 'lang=ar' }).body.message;
    const ar = run(exception, 'development', 'ar', { cookie: 'lang=en' }).body.message;
    expect(en).toBe(translateError(ErrorCode.PAYROLL_APPROVED, 'en'));
    expect(ar).toBe(translateError(ErrorCode.PAYROLL_APPROVED, 'ar'));
    expect(en).not.toBe(ar);
  });

  it('keeps a stable code from a CodedException', () => {
    const { status, body } = run(
      new CodedException(HttpStatus.CONFLICT, ErrorCode.PAYROLL_APPROVED),
    );
    expect(status).toBe(409);
    expect(body).toMatchObject({
      success: false,
      statusCode: 409,
      error: 'PAYROLL_APPROVED',
      path: '/x',
    });
  });

  it('a CodedException with data: the envelope carries its params and data (the fresh state)', () => {
    const recount = [{ id: 'p1', date: '2026-11-19' }];
    const { status, body } = run(
      CodedException.withData(HttpStatus.CONFLICT, ErrorCode.PENALTY_RECOUNT_CHANGED, { count: 1 }, { recount }),
    );
    expect(status).toBe(409);
    expect(body).toMatchObject({ error: 'PENALTY_RECOUNT_CHANGED', params: { count: 1 }, data: { recount } });
    // Without data, no `data` key.
    expect(run(new CodedException(HttpStatus.CONFLICT, ErrorCode.PAYROLL_APPROVED)).body).not.toHaveProperty('data');
  });

  it('joins ValidationPipe messages and codes them VALIDATION_FAILED', () => {
    const { status, body } = run(new BadRequestException(['a is required', 'b must be a number']));
    expect(status).toBe(400);
    expect(body).toMatchObject({
      message: 'Some fields are invalid.',
      error: 'VALIDATION_FAILED',
      details: ['a is required', 'b must be a number'],
    });
  });

  it('replaces a human error label with the status code', () => {
    const { body } = run(new NotFoundException());
    expect(body.error).toBe('NOT_FOUND');
  });

  it('maps a Prisma unique violation to 409 UNIQUE_VIOLATION', () => {
    const e = new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'x',
      meta: { target: ['national_id'] },
    });
    const { status, body } = run(e);
    expect(status).toBe(409);
    expect(body).toMatchObject({
      error: 'UNIQUE_VIOLATION',
      message: 'This value is already in use.',
    });
  });

  it('hides an unknown error message in production', () => {
    const { status, body } = run(
      new Error('connect ECONNREFUSED 10.0.0.7:5432 (internal detail)'),
      'production',
    );
    expect(status).toBe(500);
    expect(body).toMatchObject({ error: 'INTERNAL_ERROR' });
    expect(body.message).not.toContain('10.0.0.7');
  });

  it('translates the message by Accept-Language and keeps the same code', () => {
    const e = () => new CodedException(HttpStatus.CONFLICT, ErrorCode.PAYROLL_APPROVED);
    const en = run(e(), 'development', 'en').body;
    const ar = run(e(), 'development', 'ar').body;
    expect(en.error).toBe(ar.error);
    expect(en.message).toBe("This month's payroll is approved and locked.");
    expect(ar.message).toBe('رواتب هذا الشهر معتمدة ومقفلة.');
  });

  it('keeps the raw message for a code that has no translation', () => {
    const e = new Prisma.PrismaClientKnownRequestError('x', { code: 'P2034', clientVersion: 'x' });
    expect(run(e).body).toMatchObject({ error: 'P2034', message: 'Database request failed' });
  });

  it('a Prisma query it refuses to build is our bug: 500 INTERNAL_ERROR', () => {
    const e = new Prisma.PrismaClientValidationError('Unknown argument `nope`', { clientVersion: 'x' });
    const { status, body } = run(e, 'production');
    expect(status).toBe(500);
    // The message is INTERNAL_ERROR's translated one; never the query.
    expect(body).toMatchObject({ error: 'INTERNAL_ERROR', message: translateError(ErrorCode.INTERNAL_ERROR, 'en') });
    expect(JSON.stringify(body)).not.toContain('nope');
  });
});

describe('AllExceptionsFilter → error tracking (docs/ERROR_TRACKING.md)', () => {
  const captured: { error: unknown; tags: Record<string, string>; user?: unknown }[] = [];
  const fake: ErrorTrackingSdk = {
    init: jest.fn(),
    withScope: ((fn: (scope: unknown) => unknown) => {
      const entry: { error: unknown; tags: Record<string, string>; user?: unknown } = { error: undefined, tags: {} };
      const scope = {
        setTags: (t: Record<string, string>) => (entry.tags = t),
        setUser: (u: unknown) => (entry.user = u),
      };
      captured.push(entry);
      return fn(scope);
    }) as unknown as ErrorTrackingSdk['withScope'],
    captureException: ((error: unknown) => {
      captured[captured.length - 1].error = error;
      return 'id';
    }),
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    captured.length = 0;
    initErrorTracking({ dsn: 'https://k@glitchtip.example.test/1', environment: 'local', release: undefined }, fake);
  });
  afterAll(() => resetErrorTracking());

  it('never captures a 4xx: a CodedException with a 4xx status is an expected refusal', async () => {
    run(new CodedException(HttpStatus.CONFLICT, ErrorCode.PAYROLL_APPROVED));
    run(new NotFoundException());
    run(new BadRequestException(['a is required']));
    await flush();
    expect(captured).toEqual([]);
  });

  it('captures an unhandled error once, tagged with its code, status and route template', async () => {
    const boom = new Error('boom');
    run(boom, 'development', 'en', {}, {
      url: '/hr/employees/7f3c?q=x',
      baseUrl: '',
      route: { path: '/hr/employees/:id' },
      user: { id: 'u-1', email: 'a@school.test' },
    });
    await flush();
    expect(captured).toHaveLength(1);
    expect(captured[0]).toEqual({
      error: boom,
      tags: { error_code: 'INTERNAL_ERROR', status_code: '500', route: '/hr/employees/:id', method: 'GET' },
      user: { id: 'u-1' },
    });
  });

  it('a Prisma validation error is reported without the query and its values', async () => {
    const e = new Prisma.PrismaClientValidationError(
      '\nInvalid `prisma.employee.findFirst()` invocation:\n{ where: { name: "Mona Adel", nationalId: "29001011234567" } }',
      { clientVersion: 'x' },
    );
    run(e);
    await flush();
    const sent = captured[0].error as Error;
    expect(sent.message).toBe('Invalid `prisma.employee.findFirst()` invocation: (the query and its values are not sent)');
    expect(sent.name).toBe('PrismaClientValidationError');
    expect(`${sent.message}${sent.stack}`).not.toMatch(/Mona|29001011234567/);
  });

  const signedIn = { url: '/x', baseUrl: '', route: { path: '/x' }, user: { id: 'u-1' } };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it("looks up the user's role keys for a report", async () => {
    const roles = jest.fn(() => Promise.resolve(['system_admin']));
    registerErrorUserRoles(roles);
    run(new Error('boom'), 'development', 'en', {}, signedIn);
    await settle();
    expect(roles).toHaveBeenCalledWith('u-1');
    expect(captured[0].user).toEqual({ id: 'u-1', roles: ['system_admin'] });
  });

  it('does not ask the database for roles when Prisma cannot reach it', async () => {
    const roles = jest.fn(() => Promise.resolve(['system_admin']));
    registerErrorUserRoles(roles);
    run(new Prisma.PrismaClientInitializationError("Can't reach database server", 'x'), 'development', 'en', {}, signedIn);
    await settle();
    expect(roles).not.toHaveBeenCalled();
    expect(captured).toHaveLength(1);
    expect(captured[0].user).toEqual({ id: 'u-1' });
  });

  it('a role lookup that hangs is given up after the timeout: the report goes without roles', async () => {
    registerErrorUserRoles(() => new Promise<string[]>(() => undefined));
    run(new Error('boom'), 'development', 'en', {}, signedIn);
    await new Promise((resolve) => setTimeout(resolve, ROLES_LOOKUP_TIMEOUT_MS + 100));
    expect(captured).toHaveLength(1);
    expect(captured[0].user).toEqual({ id: 'u-1' });
  });

  it('sends nothing when tracking is off (no DSN)', async () => {
    resetErrorTracking();
    run(new Error('boom'));
    await flush();
    expect(captured).toEqual([]);
  });
});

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
import { AllExceptionsFilter } from './all-exceptions.filter';

/*
 * The filter and error tracking (docs/ERROR_TRACKING.md): what is reported, and that reporting
 * changes nothing about the answer — the same status and body with tracking on as with it off.
 */

function run(exception: unknown, request: Record<string, unknown> = {}, nodeEnv = 'development') {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ method: 'GET', url: '/x', headers: { 'accept-language': 'en' }, ...request }),
    }),
  } as unknown as ArgumentsHost;
  const config = { get: jest.fn().mockReturnValue(nodeEnv) } as unknown as ConfigService;
  new AllExceptionsFilter(config).catch(exception, host);
  return { status: status.mock.calls[0]?.[0] as number, body: json.mock.calls[0]?.[0] as Record<string, unknown> };
}

type Captured = { error: unknown; tags: Record<string, string>; user?: unknown };
const captured: Captured[] = [];
const fake: ErrorTrackingSdk = {
  init: jest.fn(),
  withScope: ((fn: (scope: unknown) => unknown) => {
    const entry: Captured = { error: undefined, tags: {} };
    const scope = {
      setTags: (t: Record<string, string>) => (entry.tags = { ...entry.tags, ...t }),
      setUser: (u: unknown) => (entry.user = u),
    };
    captured.push(entry);
    return fn(scope);
  }) as unknown as ErrorTrackingSdk['withScope'],
  captureException: (error: unknown) => {
    captured[captured.length - 1].error = error;
    return 'id';
  },
};
/** The report runs on a later turn of the event loop, after the answer. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const on = () => initErrorTracking({ dsn: 'https://k@glitchtip.example.test/1', environment: 'local', release: undefined }, fake);
const signedIn = { url: '/hr/employees/7f3c?q=x', baseUrl: '', route: { path: '/hr/employees/:id' }, user: { id: 'u-1', email: 'a@school.test' } };

describe('AllExceptionsFilter → error tracking', () => {
  beforeEach(async () => {
    // Reports run on a later turn of the event loop: let the previous test's land first.
    await settle();
    resetErrorTracking();
    captured.length = 0;
  });
  afterAll(() => resetErrorTracking());

  it('the answer is the same with tracking on as off, for every kind of failure', () => {
    const failures = () => [
      new Error('boom'),
      new CodedException(HttpStatus.CONFLICT, ErrorCode.PAYROLL_APPROVED),
      new NotFoundException(),
      new BadRequestException(['a is required']),
      new Prisma.PrismaClientValidationError('Unknown argument `nope`', { clientVersion: 'x' }),
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x', meta: { target: ['national_id'] } }),
    ];
    const strip = (r: ReturnType<typeof run>) => ({ ...r, body: { ...r.body, timestamp: undefined } });
    const off = failures().map((e) => strip(run(e, signedIn)));
    on();
    const tracked = failures().map((e) => strip(run(e, signedIn)));
    expect(tracked).toEqual(off);
  });

  it('a Prisma validation error still answers 400 PRISMA_VALIDATION, as before', () => {
    on();
    const { status, body } = run(new Prisma.PrismaClientValidationError('Unknown argument `nope`', { clientVersion: 'x' }));
    expect(status).toBe(400);
    expect(body).toMatchObject({ error: 'PRISMA_VALIDATION' });
  });

  it('never captures a 4xx: a CodedException with a 4xx status is an expected refusal', async () => {
    on();
    run(new CodedException(HttpStatus.CONFLICT, ErrorCode.PAYROLL_APPROVED));
    run(new NotFoundException());
    run(new BadRequestException(['a is required']));
    await settle();
    expect(captured).toEqual([]);
  });

  it('captures an unhandled error once, after the answer, tagged with its code, status and route template', async () => {
    on();
    const boom = new Error('boom');
    run(boom, signedIn);
    expect(captured).toEqual([]); // nothing yet: the answer goes first
    await settle();
    expect(captured).toHaveLength(1);
    expect(captured[0]).toEqual({
      error: boom,
      tags: { error_code: 'INTERNAL_ERROR', status_code: '500', route: '/hr/employees/:id', method: 'GET' },
      user: { id: 'u-1' },
    });
  });

  it('a Prisma validation error is reported (our bug), without the query and its values', async () => {
    on();
    const e = new Prisma.PrismaClientValidationError(
      '\nInvalid `prisma.employee.findFirst()` invocation:\n{ where: { name: "Mona Adel", nationalId: "29001011234567" } }',
      { clientVersion: 'x' },
    );
    run(e);
    await settle();
    expect(captured).toHaveLength(1);
    const sent = captured[0].error as Error;
    expect(captured[0].tags).toMatchObject({ error_code: 'PRISMA_VALIDATION', status_code: '400' });
    expect(sent.message).toBe('Invalid `prisma.employee.findFirst()` invocation: (the query and its values are not sent)');
    expect(sent.name).toBe('PrismaClientValidationError');
    expect(`${sent.message}${sent.stack}`).not.toMatch(/Mona|29001011234567/);
  });

  it("looks up the user's role keys for a report", async () => {
    on();
    const roles = jest.fn(() => Promise.resolve(['system_admin']));
    registerErrorUserRoles(roles);
    run(new Error('boom'), signedIn);
    await settle();
    expect(roles).toHaveBeenCalledWith('u-1');
    expect(captured[0].user).toEqual({ id: 'u-1', roles: ['system_admin'] });
  });

  it('does not ask the database for roles when Prisma cannot reach it', async () => {
    on();
    const roles = jest.fn(() => Promise.resolve(['system_admin']));
    registerErrorUserRoles(roles);
    run(new Prisma.PrismaClientInitializationError("Can't reach database server", 'x'), signedIn);
    await settle();
    expect(roles).not.toHaveBeenCalled();
    expect(captured).toHaveLength(1);
    expect(captured[0].user).toEqual({ id: 'u-1' });
  });

  it('a role lookup that hangs is given up after the timeout: the report goes without roles', async () => {
    on();
    registerErrorUserRoles(() => new Promise<string[]>(() => undefined));
    run(new Error('boom'), signedIn);
    await new Promise((resolve) => setTimeout(resolve, ROLES_LOOKUP_TIMEOUT_MS + 100));
    expect(captured).toHaveLength(1);
    expect(captured[0].user).toEqual({ id: 'u-1' });
  });

  it('a reporting failure never reaches the request', async () => {
    on();
    const throwing = { ...fake, captureException: () => { throw new Error('transport broken'); } } as unknown as ErrorTrackingSdk;
    initErrorTracking({ dsn: 'https://k@glitchtip.example.test/1', environment: 'local', release: undefined }, throwing);
    expect(() => run(new Error('boom'), signedIn)).not.toThrow();
    await settle();
  });

  it('sends nothing when tracking is off (no DSN)', async () => {
    run(new Error('boom'), signedIn);
    await settle();
    expect(captured).toEqual([]);
  });
});

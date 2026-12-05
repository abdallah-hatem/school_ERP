import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { spawn } from 'node:child_process';
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { initErrorTracking, resetErrorTracking } from '../src/common/error-tracking';
import { Public } from '../src/core/permissions';
import { http } from './helpers';
import { createAppAsTestUser } from './helpers/as-test-user';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * "Error tracking never affects the app" (owner, 2026-12-01; docs/ERROR_TRACKING.md), checked with
 * the real SDK started the way the API starts it, pointed at an address that refuses every
 * connection (GlitchTip down):
 * - the same response headers, on a route that answers and on one that fails;
 * - no `sentry-trace` or `baggage` header on any outgoing request (fetch or http);
 * - a failed start (database unreachable) exits non-zero, as fast as without error tracking.
 */

const DOWN_DSN = 'http://key@127.0.0.1:9/1';

@Controller('e2e-no-effect')
class NoEffectController {
  @Get('ok')
  @Public()
  ok(): { fine: true } {
    return { fine: true };
  }

  @Get('boom')
  @Public()
  boom(): never {
    throw new Error('e2e: a plain thrown error');
  }
}

@Module({ controllers: [NoEffectController] })
class NoEffectModule {}

/** Response headers that change from one request to the next on their own. */
const VOLATILE = /^(date|etag|x-ratelimit-.*|retry-after.*|ratelimit.*)$/i;

async function headersOf(app: INestApplication, path: string) {
  const res = await http(app).get(path);
  const kept = Object.entries(res.headers as Record<string, string>).filter(([name]) => !VOLATILE.test(name));
  return { status: res.status, headers: Object.fromEntries(kept.sort(([a], [b]) => a.localeCompare(b))) };
}

/** A local server that records the headers of every request it receives. */
function recordingServer(): Promise<{ server: Server; url: string; seen: IncomingHttpHeaders[] }> {
  const seen: IncomingHttpHeaders[] = [];
  const server = createServer((req, res) => {
    seen.push(req.headers);
    res.end('ok');
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/x`, seen })),
  );
}

function get(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    httpRequest(url, (res) => {
      res.resume();
      res.on('end', resolve);
    })
      .on('error', reject)
      .end();
  });
}

/** Starts the API from source with an unreachable database; resolves with its exit code and time. */
function failedStart(dsn: string): Promise<{ code: number | null; ms: number }> {
  const started = Date.now();
  // `env NAME=value … node …`: the inherited environment, with the start's own values on top.
  const vars = {
    NODE_ENV: 'production',
    PORT: '0',
    JOBS_ENABLED: 'false',
    DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:9/unreachable',
    JWT_ACCESS_SECRET: 'e2e-only-secret-'.repeat(4),
    SENTRY_DSN: dsn,
    SENTRY_ENVIRONMENT: 'dev',
  };
  const child = spawn(
    'env',
    [
      ...Object.entries(vars).map(([k, v]) => `${k}=${v}`),
      process.execPath,
      '-r',
      'ts-node/register/transpile-only',
      '-r',
      'tsconfig-paths/register',
      'src/main.ts',
    ],
    { cwd: join(__dirname, '..'), stdio: 'ignore' },
  );
  return new Promise((resolve) => child.on('exit', (code) => resolve({ code, ms: Date.now() - started })));
}

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('error tracking has no effect on the app (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    resetErrorTracking();
    ({ app } = await createAppAsTestUser((b) => b, [NoEffectModule]));
  });

  afterAll(async () => {
    resetErrorTracking();
    await Sentry.close(200).catch(() => undefined);
    await app.close();
  });

  it('the same response headers with tracking off and on (GlitchTip down)', async () => {
    resetErrorTracking();
    const off = [await headersOf(app, '/e2e-no-effect/ok'), await headersOf(app, '/e2e-no-effect/boom'), await headersOf(app, '/health')];
    expect(initErrorTracking({ dsn: DOWN_DSN, environment: 'dev', release: 'e2e' })).toBe(true);
    const on = [await headersOf(app, '/e2e-no-effect/ok'), await headersOf(app, '/e2e-no-effect/boom'), await headersOf(app, '/health')];
    expect(on).toEqual(off);
    expect(off[1].status).toBe(500);
    for (const r of on) expect(Object.keys(r.headers).filter((h) => /sentry|baggage|server-timing/i.test(h))).toEqual([]);
  });

  it('no sentry-trace or baggage header on any outgoing request', async () => {
    initErrorTracking({ dsn: DOWN_DSN, environment: 'dev', release: 'e2e' });
    const target = await recordingServer();
    try {
      // Inside a request's error report too: the API answers a 500 while we call out.
      await http(app).get('/e2e-no-effect/boom');
      await fetch(target.url);
      await get(target.url);
      expect(target.seen).toHaveLength(2);
      for (const headers of target.seen) {
        expect(headers).not.toHaveProperty('sentry-trace');
        expect(headers).not.toHaveProperty('baggage');
      }
    } finally {
      await new Promise((resolve) => target.server.close(resolve));
    }
  });

  it('a failed start exits non-zero, as fast as without error tracking', async () => {
    const off = await failedStart('');
    const on = await failedStart(DOWN_DSN);
    expect(off.code).not.toBe(0);
    expect(on.code).toBe(off.code);
    expect(on.ms).toBeLessThan(off.ms + 5000);
  }, 120_000);
});

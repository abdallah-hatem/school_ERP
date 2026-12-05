import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { errorTrackingEnabled, initErrorTracking, resetErrorTracking } from '../src/common/error-tracking';
import { Public } from '../src/core/permissions';
import { http } from './helpers';
import { createAppAsTestUser } from './helpers/as-test-user';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * Error tracking never affects the app (owner, 2026-12-01; docs/ERROR_TRACKING.md): with a DSN
 * pointing at a server that accepts the connection and never answers — GlitchTip hung — a failing
 * request still answers at once, with the same status and body as with tracking off.
 */

@Controller('e2e-error-tracking')
class BoomController {
  @Get('boom')
  @Public()
  boom(): never {
    throw new Error('e2e: a plain thrown error');
  }
}

@Module({ controllers: [BoomController] })
class BoomModule {}

/** Accepts connections and never answers (keeps the sockets open). */
function hangingServer(): Promise<{ server: Server; port: number; sockets: Set<Socket> }> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port, sockets })));
}

/** One request's status, body (without its timestamp) and how long it took. */
async function boom(app: INestApplication) {
  const started = Date.now();
  const res = await http(app).get('/e2e-error-tracking/boom');
  return { status: res.status, body: { ...(res.body as object), timestamp: undefined }, ms: Date.now() - started };
}

// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('error tracking with GlitchTip hung (e2e)', () => {
  let app: INestApplication;
  let hung: Awaited<ReturnType<typeof hangingServer>>;

  beforeAll(async () => {
    hung = await hangingServer();
    ({ app } = await createAppAsTestUser((b) => b, [BoomModule]));
  });

  afterAll(async () => {
    resetErrorTracking();
    await Sentry.close(200).catch(() => undefined);
    for (const socket of hung.sockets) socket.destroy();
    await new Promise((resolve) => hung.server.close(resolve));
    await app.close();
  });

  it('a 500 answers the same, and as fast, with tracking off and with GlitchTip hung', async () => {
    resetErrorTracking();
    const off = [];
    for (let i = 0; i < 5; i += 1) off.push(await boom(app));

    expect(initErrorTracking({ dsn: `http://key@127.0.0.1:${hung.port}/1`, environment: 'dev', release: 'e2e' })).toBe(true);
    expect(errorTrackingEnabled()).toBe(true);
    const on = [];
    for (let i = 0; i < 20; i += 1) on.push(await boom(app));

    // Same answer.
    for (const r of on) expect({ status: r.status, body: r.body }).toEqual({ status: off[0].status, body: off[0].body });
    expect(on[0].status).toBe(500);
    // As fast: no request waits on the hung GlitchTip (a normal 500 here takes a few ms).
    const slowestOff = Math.max(...off.map((r) => r.ms));
    for (const r of on) expect(r.ms).toBeLessThan(Math.max(1000, slowestOff * 5));
    // The events really went out (to the hung server): the connection was opened.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(hung.sockets.size).toBeGreaterThan(0);
  });

  it('the app shuts down promptly with events still pending', async () => {
    const started = Date.now();
    await Sentry.close(500);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

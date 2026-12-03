import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Express } from 'express';
import { createServer, type IncomingMessage, type Server, type ServerOptions, type ServerResponse } from 'node:http';
import { markInternalListener } from './common/security/internal-listener';
import { securityHeaders } from './common/security/security-headers';

/** App-level setup shared by main.ts and the e2e harness, so tests run the real configuration. */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService);
  // Proxy headers (X-Forwarded-For) are believed only when the deployment names its proxies
  // (TRUST_PROXY); otherwise the client IP is the socket's (docs/ARCHITECTURE.md → Security).
  const trustProxy = config.get<number | string | null>('http.trustProxy') ?? null;
  if (trustProxy !== null) {
    (app.getHttpAdapter().getInstance() as Express).set('trust proxy', trustProxy);
  }
  // JSON bodies up to 1 MB: a contract template carries two texts of up to 200 KB each (spec →
  // Templates); everything else stays far below. Uploads are multipart, capped by their own rules.
  (app as NestExpressApplication).useBodyParser('json', { limit: '1mb' });
  app.use(securityHeaders({ hsts: config.get<boolean>('auth.cookieSecure') ?? false }));
  app.enableCors({ origin: config.get<string>('corsOrigin'), credentials: true });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.enableShutdownHooks();
}

const internalServers = new WeakMap<INestApplication, Server>();

/**
 * Starts the internal listener (`INTERNAL_PORT`, docs/ARCHITECTURE.md → Public website and the
 * internal service API), after `app.listen`: a second HTTP server over the same Express app — one
 * Nest app, so one set of modules, jobs, event listeners and database pool — whose requests are
 * marked before Express sees them. The guards then serve only `@ServiceKey` routes on it, and
 * refuse those routes (404) on the public port. Closed with the app. Null when INTERNAL_PORT is unset.
 */
export async function startInternalListener(app: INestApplication): Promise<Server | null> {
  const port = app.get(ConfigService).get<number | null>('internalPort') ?? null;
  if (port === null) return null;
  const express = app.getHttpAdapter().getInstance() as (
    req: IncomingMessage,
    res: ServerResponse,
  ) => void;
  const limits = app.get(ConfigService).get<{ requestTimeoutMs: number; headersTimeoutMs: number }>('internalHttp') ?? {
    requestTimeoutMs: 60_000,
    headersTimeoutMs: 10_000,
  };
  const server = createServer(internalServerOptions(limits), (req, res) => {
    markInternalListener(req);
    express(req, res);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolve());
  });
  internalServers.set(app, server);
  const closeApp = app.close.bind(app);
  app.close = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeApp();
  };
  return server;
}

/**
 * The internal listener's time limits (`INTERNAL_REQUEST_TIMEOUT_MS`, 60 s; `INTERNAL_HEADERS_TIMEOUT_MS`,
 * 10 s): a request still unfinished past them is answered 408 and its connection closed — a slow or
 * stalled upload can't hold a connection or a submission slot for long. Checked every second (Node's
 * default is every 30 s, which would let a stalled one stay that much longer).
 */
export function internalServerOptions(limits: { requestTimeoutMs: number; headersTimeoutMs: number }): ServerOptions {
  return {
    requestTimeout: limits.requestTimeoutMs,
    headersTimeout: Math.min(limits.headersTimeoutMs, limits.requestTimeoutMs),
    connectionsCheckingInterval: Math.min(1000, limits.headersTimeoutMs),
  };
}

/** The internal listener `startInternalListener` started for this app (e2e). */
export function internalServerOf(app: INestApplication): Server | undefined {
  return internalServers.get(app);
}

import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { errorTrackingConfig } from '../../config/error-tracking';
import { validateEnv } from '../../config/env.validation';
import { DebugErrorsController } from './debug-errors.controller';
import { DiagnosticsModule } from './diagnostics.module';

describe('the debug routes (docs/ERROR_TRACKING.md)', () => {
  it('are absent without the flag: the module registers no controller', () => {
    expect(DiagnosticsModule.register(false).controllers ?? []).toEqual([]);
    expect(DiagnosticsModule.register(true).controllers).toEqual([DebugErrorsController]);
  });

  it('are absent without the flag: GET /__debug/errors/server-error answers 404', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [DiagnosticsModule.register(false)] }).compile();
    const app: INestApplication = moduleRef.createNestApplication();
    await app.init();
    try {
      await request(app.getHttpServer()).get('/__debug/errors/server-error').expect(404);
    } finally {
      await app.close();
    }
  });

  it('the flag is off unless ERROR_TEST_ROUTES=1', () => {
    expect(errorTrackingConfig({}).testRoutes).toBe(false);
    expect(errorTrackingConfig({ ERROR_TEST_ROUTES: '0', SENTRY_ENVIRONMENT: 'dev' }).testRoutes).toBe(false);
    expect(errorTrackingConfig({ ERROR_TEST_ROUTES: '1', SENTRY_ENVIRONMENT: 'dev' }).testRoutes).toBe(true);
  });
});

describe('ERROR_TEST_ROUTES is refused at boot outside local and dev', () => {
  const BASE = { DATABASE_URL: 'postgresql://u:p@localhost:5442/db', JWT_ACCESS_SECRET: 'x'.repeat(32) };

  it('refuses to boot with ERROR_TEST_ROUTES=1 on prod', () => {
    expect(() => errorTrackingConfig({ ERROR_TEST_ROUTES: '1', SENTRY_ENVIRONMENT: 'prod' })).toThrow(/ERROR_TEST_ROUTES/);
    expect(() => validateEnv({ ...BASE, ERROR_TEST_ROUTES: '1', SENTRY_ENVIRONMENT: 'prod' })).toThrow(/ERROR_TEST_ROUTES/);
  });

  it('refuses it on testing, and when the environment is not named', () => {
    expect(() => errorTrackingConfig({ ERROR_TEST_ROUTES: '1', SENTRY_ENVIRONMENT: 'testing' })).toThrow(/ERROR_TEST_ROUTES/);
    expect(() => errorTrackingConfig({ ERROR_TEST_ROUTES: '1' })).toThrow(/ERROR_TEST_ROUTES/);
    expect(() => validateEnv({ ...BASE, ERROR_TEST_ROUTES: '1' })).toThrow(/ERROR_TEST_ROUTES/);
  });

  it('boots on dev with it, and on prod without it', () => {
    expect(() => validateEnv({ ...BASE, ERROR_TEST_ROUTES: '1', SENTRY_ENVIRONMENT: 'dev' })).not.toThrow();
    expect(() => validateEnv({ ...BASE, SENTRY_ENVIRONMENT: 'prod' })).not.toThrow();
  });

  it('an unknown environment name never stops a boot (it counts as local), but never allows the debug routes', () => {
    expect(errorTrackingConfig({ SENTRY_ENVIRONMENT: 'staging' }).environment).toBe('local');
    expect(() => validateEnv({ ...BASE, SENTRY_ENVIRONMENT: 'staging' })).not.toThrow();
    expect(() => errorTrackingConfig({ SENTRY_ENVIRONMENT: 'staging', ERROR_TEST_ROUTES: '1' })).toThrow(/ERROR_TEST_ROUTES/);
  });
});

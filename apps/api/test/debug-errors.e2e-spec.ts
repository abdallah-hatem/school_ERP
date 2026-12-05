import { INestApplication } from '@nestjs/common';
import { DEBUG_ERROR_KINDS, debugErrorMethod } from '@school-erp/shared/error-tracking';
import { http } from './helpers';
import { ANONYMOUS_HEADER, createAppAsTestUser } from './helpers/as-test-user';
import { cleanUpSideEffects } from './helpers/side-effects';

/*
 * Error tracking's debug routes (docs/ERROR_TRACKING.md) exist only with ERROR_TEST_ROUTES=1 on
 * local or dev. CI and the e2e suite never set it: every kind, with its own method, is the plain
 * 404 of an unknown address, signed in or not.
 */
// The outbox events, notifications, job runs, sign-in counters, settings and counters this file causes.
cleanUpSideEffects();

describe('debug error routes without ERROR_TEST_ROUTES (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    ({ app } = await createAppAsTestUser());
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(DEBUG_ERROR_KINDS)('/__debug/errors/%s → 404, signed in', async (kind) => {
    const path = `/__debug/errors/${kind}`;
    const res = await (debugErrorMethod(kind) === 'POST' ? http(app).post(path) : http(app).get(path)).expect(404);
    expect(res.body).toMatchObject({ success: false, statusCode: 404, error: 'NOT_FOUND' });
  });

  it('→ 404 signed out too (never a 401 that confirms they exist)', async () => {
    await http(app).get('/__debug/errors/server-error').set(ANONYMOUS_HEADER, '1').expect(404);
    await http(app).post('/__debug/errors/job-error').set(ANONYMOUS_HEADER, '1').expect(404);
  });
});

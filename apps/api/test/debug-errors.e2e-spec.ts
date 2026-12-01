import { INestApplication } from '@nestjs/common';
import { DEBUG_ERROR_KINDS } from '@school-erp/shared';
import { http } from './helpers';
import { ANONYMOUS_HEADER, createAppAsTestUser } from './helpers/as-test-user';

/*
 * Error tracking's debug routes (docs/ERROR_TRACKING.md) exist only with ERROR_TEST_ROUTES=1 on
 * local or dev. CI and the e2e suite never set it: every kind is the plain 404 of an unknown
 * address, signed in (as a System admin) or not.
 */
describe('debug error routes without ERROR_TEST_ROUTES (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    ({ app } = await createAppAsTestUser());
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(DEBUG_ERROR_KINDS)('GET /__debug/errors/%s → 404, signed in', async (kind) => {
    const res = await http(app).get(`/__debug/errors/${kind}`).expect(404);
    expect(res.body).toMatchObject({ success: false, statusCode: 404, error: 'NOT_FOUND' });
  });

  it('GET /__debug/errors/server-error → 404 signed out too (never a 401 that confirms it)', async () => {
    await http(app).get('/__debug/errors/server-error').set(ANONYMOUS_HEADER, '1').expect(404);
  });
});

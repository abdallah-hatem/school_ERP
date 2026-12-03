import { test } from '@playwright/test';
import { env } from './support/env';
import { checkApplications } from './support/recruitment-applications';
import { settleStreams } from './support/stream';
import { signIn } from './support/ui';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/** A job's applications and an application's page (plan T11), desktop in English. */
test('applications (desktop): open a job’s applications, move one, reject one, bulk reject', async ({ page }, info) => {
  test.setTimeout(180_000);
  test.skip(!env.canSubmitApplications, 'no website key (smoke against dev): no application can be submitted');
  await signIn(page, 'en');
  await checkApplications(page, info, 'en', 'desktop-en');
});

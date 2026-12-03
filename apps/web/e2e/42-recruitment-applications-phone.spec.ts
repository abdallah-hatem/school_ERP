import { test } from '@playwright/test';
import { env } from './support/env';
import { checkApplications } from './support/recruitment-applications';
import { settleStreams } from './support/stream';
import { signIn } from './support/ui';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/** Runs in the `phone-ar` project only (390×844): the same flow on the phone cards, in Arabic. */
test('applications (phone): open a job’s applications, move one, reject one, bulk reject', async ({ page }, info) => {
  test.setTimeout(180_000);
  test.skip(!env.canSubmitApplications, 'no website key (smoke against dev): no application can be submitted');
  await signIn(page, 'ar');
  await checkApplications(page, info, 'ar', 'phone-ar');
});

import { test } from '@playwright/test';
import { env } from './support/env';
import { checkHire } from './support/recruitment-hire';
import { settleStreams } from './support/stream';
import { signIn } from './support/ui';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/** Runs in the `phone-ar` project only (390×844): the same flow on a phone, in Arabic. */
test('hire (phone): a hired application → create the employee record → the application shows the link', async ({ page }, info) => {
  test.setTimeout(180_000);
  test.skip(!env.canSubmitApplications, 'no website key (smoke against dev): no application can be submitted');
  await signIn(page, 'ar');
  await checkHire(page, info, 'ar', 'phone-ar');
});

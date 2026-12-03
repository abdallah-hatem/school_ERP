import { test } from '@playwright/test';
import { checkJobs } from './support/recruitment-jobs';
import { settleStreams } from './support/stream';
import { signIn } from './support/ui';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/** Runs in the `phone-ar` project only (390×844): the same flow on the phone cards, in Arabic. */
test('jobs (phone): publish checks shown inline, then published, listed and closed', async ({ page }, info) => {
  test.setTimeout(120_000);
  await signIn(page, 'ar');
  await checkJobs(page, info, 'ar', 'phone-ar');
});

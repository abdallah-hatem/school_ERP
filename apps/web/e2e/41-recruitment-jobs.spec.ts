import { test } from '@playwright/test';
import { checkJobs } from './support/recruitment-jobs';
import { settleStreams } from './support/stream';
import { signIn } from './support/ui';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/** Recruitment → Jobs (plan T10), desktop in English: the list, New job's checks, publish, close. */
test('jobs (desktop): publish checks shown inline, then published, listed and closed', async ({ page }, info) => {
  test.setTimeout(120_000);
  await signIn(page, 'en');
  await checkJobs(page, info, 'en', 'desktop-en');
});

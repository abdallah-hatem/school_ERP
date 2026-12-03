import { test } from '@playwright/test';
import { checkRecruitmentSettings } from './support/recruitment-settings';
import { settleStreams } from './support/stream';
import { signIn } from './support/ui';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/** Runs in the `phone-ar` project only (390×844): the same flow in Arabic, right to left. */
test('Settings → Recruitment (phone): change the careers intro and save (ar)', async ({ page }, info) => {
  await signIn(page, 'ar');
  await checkRecruitmentSettings(page, info, 'ar', 'phone-ar');
});

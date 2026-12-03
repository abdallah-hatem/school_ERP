import { test } from '@playwright/test';
import { checkRecruitmentSettings } from './support/recruitment-settings';
import { settleStreams } from './support/stream';
import { signIn } from './support/ui';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/** Settings → Recruitment on a desktop, in English (plan T13): open it, change the intro, save. */
test('Settings → Recruitment: change the careers intro and save (en)', async ({ page }, info) => {
  await signIn(page, 'en');
  await checkRecruitmentSettings(page, info, 'en', 'en');
});

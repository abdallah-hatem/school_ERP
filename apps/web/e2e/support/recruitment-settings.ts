import { expect, type Page, type TestInfo } from '@playwright/test';
import type { Language, RecruitmentSettings } from '@school-erp/shared';
import { Api } from './api';
import { t } from './i18n';
import { expectNoHorizontalScroll, settle, shoot } from './ui';

/*
 * Settings → Recruitment (plan T13). Shared by the desktop (EN) and phone (AR) specs: open the
 * section, change the careers intro, save. The intro isn't part of the privacy notice, so the notice
 * version stays where it was; the saved intro is what the API now returns and what a reload shows.
 */
export async function checkRecruitmentSettings(page: Page, info: TestInfo, locale: Language, tag: string): Promise<void> {
  const api = await Api.asAdmin();
  const before = await api.get<RecruitmentSettings>('/recruitment/settings');
  const versionText = t(locale, 'settings.recruitment.notice.version', { version: before.privacyNoticeVersion });

  await page.goto(`/${locale}/settings?section=recruitment`);
  await expect(page.getByRole('heading', { name: t(locale, 'settings.recruitment.notice.title') })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const version = page.getByTestId('notice-version');
  await expect(version).toHaveText(versionText);
  await expectNoHorizontalScroll(page);

  const intro = `${locale === 'ar' ? 'انضم إلى فريقنا' : 'Join our team'} ${Date.now().toString(36)}`;
  const field = page.getByRole('textbox', { name: t(locale, `settings.recruitment.intro.${locale}`), exact: true });
  await field.fill(intro);
  await expect(page.getByText(t(locale, 'settings.save.unsaved'))).toBeVisible();
  await page.getByRole('button', { name: t(locale, 'common.actions.save'), exact: true }).click();
  await expect(page.getByText(t(locale, 'settings.save.saved'))).toBeVisible();
  // The intro isn't the notice: no new version.
  await expect(version).toHaveText(versionText);

  const after = await api.get<RecruitmentSettings>('/recruitment/settings');
  await api.dispose();
  expect(after[locale === 'ar' ? 'careersIntroAr' : 'careersIntroEn']).toBe(intro);
  expect(after.privacyNoticeVersion).toBe(before.privacyNoticeVersion);

  await page.reload();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(field).toHaveValue(intro);
  await settle(page);
  await shoot(page, info, `recruitment-settings-${tag}`);
}

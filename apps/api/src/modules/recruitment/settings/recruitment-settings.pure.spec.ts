import { RecruitmentSettingKey as K, SETTING_DEFAULTS } from '@school-erp/shared';
import {
  RECRUITMENT_SETTING_KEYS,
  settingsChanges,
  toRecruitmentSettings,
  type RecruitmentValues,
} from './recruitment-settings.pure';

/*
 * Settings → Recruitment's save (plan T7; G-13; scenarios 18, 26, 31): only the changed keys are
 * written, and the notice's version goes up when the notice's text or the retention months change.
 */

const current = Object.fromEntries(RECRUITMENT_SETTING_KEYS.map((k) => [k, SETTING_DEFAULTS[k]])) as RecruitmentValues;

describe('Settings → Recruitment — what a save writes', () => {
  it('S31 / E40 / G-13 — retention 6 → 12: the months and a new notice version', () => {
    expect(settingsChanges(current, { retentionMonths: 12 })).toEqual({
      [K.RETENTION_MONTHS]: 12,
      [K.PRIVACY_NOTICE_VERSION]: 2,
    });
  });

  it('S26 — the notice edited (either language): a new version', () => {
    expect(settingsChanges({ ...current, [K.PRIVACY_NOTICE_VERSION]: 4 }, { privacyNoticeAr: 'نص جديد' })).toEqual({
      [K.PRIVACY_NOTICE_AR]: 'نص جديد',
      [K.PRIVACY_NOTICE_VERSION]: 5,
    });
    expect(settingsChanges(current, { privacyNoticeEn: 'New text, kept {retentionMonths} months.' })).toMatchObject({
      [K.PRIVACY_NOTICE_VERSION]: 2,
    });
  });

  it('the notice and the months together: one new version, not two', () => {
    expect(settingsChanges(current, { privacyNoticeEn: 'x', retentionMonths: 3 })[K.PRIVACY_NOTICE_VERSION]).toBe(2);
  });

  it('the intro, the CAPTCHA switch and the limits: no new version', () => {
    expect(
      settingsChanges(current, { careersIntroEn: 'Join us', captchaEnabled: true, perIpPerHour: 80, perIpEmailPerHour: 5 }),
    ).toEqual({
      [K.CAREERS_INTRO_EN]: 'Join us',
      [K.CAPTCHA_ENABLED]: true,
      [K.LIMITS_PER_IP_PER_HOUR]: 80,
      [K.LIMITS_PER_IP_EMAIL_PER_HOUR]: 5,
    });
  });

  it('the same values again (a second click): nothing written, no new version', () => {
    expect(
      settingsChanges(current, {
        retentionMonths: current[K.RETENTION_MONTHS],
        privacyNoticeEn: current[K.PRIVACY_NOTICE_EN],
        captchaEnabled: false,
      }),
    ).toEqual({});
    expect(settingsChanges(current, {})).toEqual({});
  });

  it('a stored text with stray spaces or line breaks, saved again as the same text (trimmed by the schema): no change, no new version', () => {
    const stored = { ...current, [K.PRIVACY_NOTICE_EN]: '  Our notice.\n', [K.CAREERS_INTRO_AR]: ' مرحبا ' };
    expect(settingsChanges(stored, { privacyNoticeEn: 'Our notice.', careersIntroAr: 'مرحبا' })).toEqual({});
  });

  it('the default notice (the seed’s) is stored trimmed, so saving it unchanged is a no-op', () => {
    expect(SETTING_DEFAULTS[K.PRIVACY_NOTICE_EN]).toBe(SETTING_DEFAULTS[K.PRIVACY_NOTICE_EN].trim());
    expect(SETTING_DEFAULTS[K.PRIVACY_NOTICE_AR]).toBe(SETTING_DEFAULTS[K.PRIVACY_NOTICE_AR].trim());
    expect(
      settingsChanges(current, {
        privacyNoticeEn: SETTING_DEFAULTS[K.PRIVACY_NOTICE_EN].trim(),
        privacyNoticeAr: SETTING_DEFAULTS[K.PRIVACY_NOTICE_AR].trim(),
      }),
    ).toEqual({});
  });

  it('the response names every field, the version included', () => {
    expect(toRecruitmentSettings(current)).toEqual({
      privacyNoticeEn: SETTING_DEFAULTS[K.PRIVACY_NOTICE_EN],
      privacyNoticeAr: SETTING_DEFAULTS[K.PRIVACY_NOTICE_AR],
      privacyNoticeVersion: 1,
      careersIntroEn: '',
      careersIntroAr: '',
      retentionMonths: 6,
      captchaEnabled: false,
      perIpPerHour: 60,
      perIpEmailPerHour: 3,
    });
  });
});

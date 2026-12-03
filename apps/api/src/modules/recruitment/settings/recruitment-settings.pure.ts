import {
  RecruitmentSettingKey as K,
  type RecruitmentSettings,
  type RecruitmentSettingsParsed,
  type SettingValueMap,
} from '@school-erp/shared';

/** Recruitment's settings as stored, one value per key. */
export type RecruitmentValues = { [Key in K]: SettingValueMap[Key] };

export const RECRUITMENT_SETTING_KEYS = Object.values(K);

/** Each field of `PUT /recruitment/settings` and the key it writes (the version is never sent). */
const FIELD_KEYS = {
  privacyNoticeEn: K.PRIVACY_NOTICE_EN,
  privacyNoticeAr: K.PRIVACY_NOTICE_AR,
  careersIntroEn: K.CAREERS_INTRO_EN,
  careersIntroAr: K.CAREERS_INTRO_AR,
  retentionMonths: K.RETENTION_MONTHS,
  captchaEnabled: K.CAPTCHA_ENABLED,
  perIpPerHour: K.LIMITS_PER_IP_PER_HOUR,
  perIpEmailPerHour: K.LIMITS_PER_IP_EMAIL_PER_HOUR,
} as const satisfies Record<keyof RecruitmentSettingsParsed, K>;

/** What the applicant reads changes with these: a new notice version (G-13). */
const NOTICE_KEYS: readonly K[] = [K.PRIVACY_NOTICE_EN, K.PRIVACY_NOTICE_AR, K.RETENTION_MONTHS];

/**
 * The keys a save writes (only those whose value changes) — and, when the notice's text in either
 * language or the retention months change, the notice's version + 1 (G-13: the retention months are
 * in the text applicants read through `{retentionMonths}`). A save that changes nothing writes nothing.
 */
export function settingsChanges(current: RecruitmentValues, input: RecruitmentSettingsParsed): Partial<RecruitmentValues> {
  const out: Partial<Record<K, unknown>> = {};
  for (const [field, key] of Object.entries(FIELD_KEYS) as [keyof RecruitmentSettingsParsed, K][]) {
    const value = input[field];
    // The input comes trimmed (the schema); a stored text is compared trimmed too, so saving the
    // same notice again never makes a new version over a stray space or line break.
    const stored = current[key];
    if (value !== undefined && value !== (typeof stored === 'string' ? stored.trim() : stored)) out[key] = value;
  }
  if (NOTICE_KEYS.some((key) => key in out)) {
    out[K.PRIVACY_NOTICE_VERSION] = current[K.PRIVACY_NOTICE_VERSION] + 1;
  }
  return out as Partial<RecruitmentValues>;
}

export function toRecruitmentSettings(v: RecruitmentValues): RecruitmentSettings {
  return {
    privacyNoticeEn: v[K.PRIVACY_NOTICE_EN],
    privacyNoticeAr: v[K.PRIVACY_NOTICE_AR],
    privacyNoticeVersion: v[K.PRIVACY_NOTICE_VERSION],
    careersIntroEn: v[K.CAREERS_INTRO_EN],
    careersIntroAr: v[K.CAREERS_INTRO_AR],
    retentionMonths: v[K.RETENTION_MONTHS],
    captchaEnabled: v[K.CAPTCHA_ENABLED],
    perIpPerHour: v[K.LIMITS_PER_IP_PER_HOUR],
    perIpEmailPerHour: v[K.LIMITS_PER_IP_EMAIL_PER_HOUR],
  };
}

import 'server-only';
import type { WebsiteSchoolProfile } from '@school-erp/shared';
import { FALLBACK_LOCALE, type Locale } from '@/shared/i18n/config';
import { erp, erpConfigured, isErpError, type ErpClient } from './erp';

/*
 * The school this website belongs to. The website is a generic product: every school-specific word
 * and picture comes from the ERP's school profile (`GET /school` of the internal API; docs/ARCHITECTURE.md
 * → Public website), through `lib/erp.ts`.
 *
 * - **The source is picked from env, here:** with an ERP configured (its address and key, `erpConfigured`)
 *   the ERP; without, placeholder values — never a real school's name or logo (CLAUDE.md:
 *   client material is seed data only) — for a website run alone in development.
 * - **Cached in this process** for 60 s on top of the ERP client's data cache, single-flight, so the
 *   proxy — which runs for every request, scanners' 404s included, and may have no data cache —
 *   reaches the ERP at most once a minute. After a failure the last profile is served until an hour
 *   after the ERP last answered (`fetchedAt`, carried through the data cache too — a school's name
 *   and logo rarely change), and a new attempt waits 5 s, so an ERP outage never makes every request
 *   wait for the timeout. Past that hour, or with nothing to serve, the error is thrown: the proxy
 *   answers a page with 503 "careers unavailable" (and routes `/` by the fallback language), the
 *   layout turns its header neutral (`getSchoolProfileOrNull`), a page that still meets it shows
 *   "careers unavailable".
 */

export interface SchoolProfile extends Omit<WebsiteSchoolProfile, 'logo'> {
  /** The current logo's version, or null: the line-drawn crest. */
  logoVersion: string | null;
  /** The logo on the website's own origin, at its versioned address, or null. */
  logoUrl: string | null;
}

/** The logo's address on the website: one per version, so it can be cached for ever. */
export function logoPath(version: string): string {
  return `/school-logo-${version}.png`;
}

/** The ERP's profile as the website uses it. */
export function fromErp(profile: WebsiteSchoolProfile): SchoolProfile {
  const { logo, ...rest } = profile;
  return { ...rest, logoVersion: logo?.version ?? null, logoUrl: logo ? logoPath(logo.version) : null };
}

/** Placeholder values that read as placeholders, in both languages. */
export const PLACEHOLDER_SCHOOL_PROFILE: SchoolProfile = Object.freeze({
  name: Object.freeze({ en: 'School name', ar: 'اسم المدرسة' }),
  defaultLanguage: FALLBACK_LOCALE,
  logoVersion: null,
  logoUrl: null,
  address: Object.freeze({ en: null, ar: null }),
  careersIntro: Object.freeze({ en: null, ar: null }),
  privacyNotice: Object.freeze({ en: 'Privacy notice', ar: 'إشعار الخصوصية', version: 1, retentionMonths: 12 }),
  captcha: Object.freeze({ enabled: false }),
  limits: Object.freeze({ submissionsPerIpPerHour: 60, submissionsPerIpEmailPerHour: 3 }),
});

export const PROFILE_FRESH_MS = 60_000;
export const PROFILE_STALE_MAX_MS = 60 * 60_000;
export const PROFILE_RETRY_AFTER_FAILURE_MS = 5_000;

/** A profile and when the ERP gave it (ms). */
export interface LoadedProfile {
  profile: SchoolProfile;
  fetchedAt: number;
}

/** A profile cache over `load` (the ERP, or a fake in tests), with its own clock. */
export function createSchoolProfileCache(load: (applicantIp: string | null) => Promise<LoadedProfile>, now: () => number = Date.now) {
  /** `checkedAt`: when this memo last asked; `fetchedAt`: when the ERP gave the answer (its age). */
  let value: { profile: SchoolProfile; checkedAt: number; fetchedAt: number } | null = null;
  let pending: Promise<SchoolProfile> | null = null;
  let failedAt: number | null = null;
  let lastError: unknown = null;

  return async function get(applicantIp: string | null = null): Promise<SchoolProfile> {
    const t = now();
    const servable = value && t - value.fetchedAt < PROFILE_STALE_MAX_MS ? value.profile : null;
    if (servable && value && t - value.checkedAt < PROFILE_FRESH_MS) return servable;
    if (failedAt !== null && t - failedAt < PROFILE_RETRY_AFTER_FAILURE_MS) {
      if (servable) return servable;
      throw lastError;
    }
    pending ??= load(applicantIp)
      .then(({ profile, fetchedAt }) => {
        value = { profile, checkedAt: now(), fetchedAt };
        failedAt = null;
        return profile;
      })
      .catch((e: unknown) => {
        failedAt = now();
        lastError = e;
        throw e;
      })
      .finally(() => {
        pending = null;
      });
    try {
      return await pending;
    } catch (e) {
      if (servable) return servable;
      throw e;
    }
  };
}

/** The ERP as the profile's source. */
export function erpSchoolProfileSource(client: () => ErpClient) {
  return async (applicantIp: string | null): Promise<LoadedProfile> => {
    const { profile, fetchedAt } = await client().schoolWithTime(applicantIp);
    return { profile: fromErp(profile), fetchedAt };
  };
}

let cached: ReturnType<typeof createSchoolProfileCache> | null = null;

/**
 * The school's profile. `applicantIp`: the visitor whose request this is, sent to the ERP when the
 * cache misses. Throws `ErpError` when the ERP is unavailable and there is no recent profile.
 */
export function getSchoolProfile(applicantIp: string | null = null): Promise<SchoolProfile> {
  if (!erpConfigured()) return Promise.resolve(PLACEHOLDER_SCHOOL_PROFILE);
  cached ??= createSchoolProfileCache(erpSchoolProfileSource(erp));
  return cached(applicantIp);
}

/**
 * The profile, or null while the ERP is unavailable and there is no recent profile — for the parts
 * that can do without the school (the layout's header and footer turn neutral; the page itself then
 * shows "careers unavailable"). Any other failure is still thrown.
 */
export async function getSchoolProfileOrNull(applicantIp: string | null = null): Promise<SchoolProfile | null> {
  try {
    return await getSchoolProfile(applicantIp);
  } catch (e) {
    if (isErpError(e)) return null;
    throw e;
  }
}

/** The school's default language, for the language routing: the fallback when the ERP can't say. */
export async function defaultLanguage(applicantIp: string | null): Promise<Locale> {
  try {
    return (await getSchoolProfile(applicantIp)).defaultLanguage;
  } catch {
    return FALLBACK_LOCALE;
  }
}

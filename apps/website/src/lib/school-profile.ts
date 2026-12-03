import { FALLBACK_LOCALE, type Locale } from '@/shared/i18n/config';

/*
 * The school this website belongs to. The website is a generic product: every school-specific word
 * and picture comes from the ERP (docs/ARCHITECTURE.md → Public website). Until the ERP client lands
 * (T16: `lib/erp.ts`, `GET /internal/website/v1/school`), a stub answers with placeholder values —
 * never a real school's name or logo (CLAUDE.md: client material is seed data only).
 */

export interface SchoolProfile {
  /** The school's name in each language (shown in the language of the page). */
  name: Record<Locale, string>;
  /** Where `/` goes. */
  defaultLanguage: Locale;
  /** The school's logo on the website's own origin (versioned), or null: the line-drawn crest. */
  logoUrl: string | null;
}

/** Where the profile comes from: the stub now, the ERP's school-profile endpoint from T16. */
export interface SchoolProfileSource {
  load(): Promise<SchoolProfile>;
}

/** Placeholder values that read as placeholders, in both languages. */
export const PLACEHOLDER_SCHOOL_PROFILE: SchoolProfile = Object.freeze({
  name: Object.freeze({ en: 'School name', ar: 'اسم المدرسة' }),
  defaultLanguage: FALLBACK_LOCALE,
  logoUrl: null,
});

export const stubSchoolProfileSource: SchoolProfileSource = {
  load: async () => PLACEHOLDER_SCHOOL_PROFILE,
};

let source: SchoolProfileSource = stubSchoolProfileSource;

/** The school's profile for this request. */
export function getSchoolProfile(): Promise<SchoolProfile> {
  return source.load();
}

/** Tests (and T16's wiring) swap the source. */
export function setSchoolProfileSource(next: SchoolProfileSource): void {
  source = next;
}

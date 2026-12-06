import type { WebsiteJobDetail } from '@school-erp/shared';
import { absoluteUrl } from '@/shared/lib/seo';
import type { SchoolProfile } from '@/lib/erp/school-profile';
import type { Locale } from '@/shared/i18n/config';
import { endOfSchoolDay } from './dates';
import { isClosed, jobPath, textIn } from './jobs';

/*
 * The job page's `JobPosting` structured data (schema.org, JSON-LD; spec → The website → SEO):
 * title, description, `datePosted`, `validThrough` = the deadline's end of day in Cairo,
 * `employmentType` FULL_TIME / PART_TIME, `hiringOrganization` with the school's name and logo,
 * `jobLocation` with the school's address and `addressCountry: EG`, `directApply: true`. Only on an
 * open job: a closed one is `noindex` and carries none.
 *
 * Every value is HR's or the school's text, so the JSON is written escaped for an HTML `<script>`
 * (`serializeJsonLd`): `<`, `>` and `&` as `<`… so a title holding `</script>` can't end the
 * block, and the line separators JavaScript reads as line ends.
 */

export interface JobPostingInput {
  job: WebsiteJobDetail;
  locale: Locale;
  school: Pick<SchoolProfile, 'name' | 'address' | 'logoUrl'>;
  /** `PUBLIC_BASE_URL` (absolute addresses for the job and the logo); null leaves them out. */
  base: string | null;
}

/**
 * The text applicants read: the description, then the requirements, in the page's language (else
 * the other), and that other language when every part of it fell back (`inLanguage`).
 */
function descriptionText(job: WebsiteJobDetail, locale: Locale): { text: string; fallbackLang: Locale | null } {
  const parts = [textIn(job.description, locale), textIn(job.requirements, locale)].filter((p) => p !== null);
  const fallback = parts.length > 0 && parts.every((p) => p.fallback);
  return { text: parts.map((p) => p.text).join('\n\n'), fallbackLang: fallback ? parts[0]!.lang : null };
}

export function jobPostingJsonLd({ job, locale, school, base }: JobPostingInput): Record<string, unknown> | null {
  if (isClosed(job)) return null;
  const address = textIn(school.address, locale)?.text ?? null;
  const organization: Record<string, unknown> = {
    '@type': 'Organization',
    name: school.name[locale],
    ...(base && school.logoUrl ? { logo: absoluteUrl(base, school.logoUrl) } : {}),
  };
  const description = descriptionText(job, locale);
  return {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: job.title[locale],
    description: description.text || job.title[locale],
    ...(description.fallbackLang ? { inLanguage: description.fallbackLang } : {}),
    identifier: {
      '@type': 'PropertyValue',
      name: school.name[locale],
      value: job.publicId,
    },
    datePosted: job.publishedAt,
    ...(job.deadline ? { validThrough: endOfSchoolDay(job.deadline) } : {}),
    employmentType: job.employmentType === 'FULL_TIME' ? 'FULL_TIME' : 'PART_TIME',
    hiringOrganization: organization,
    jobLocation: {
      '@type': 'Place',
      address: {
        '@type': 'PostalAddress',
        ...(address ? { streetAddress: address } : {}),
        addressCountry: 'EG',
      },
    },
    directApply: true,
    totalJobOpenings: job.openings,
    ...(base ? { url: absoluteUrl(base, jobPath(locale, job)) } : {}),
  };
}

/** JSON for inside `<script type="application/ld+json">`: nothing in it can close the element or break a line. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(LINE_SEPARATORS, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
}

/** U+2028 and U+2029: valid in JSON, but line ends to older JavaScript parsers. */
const LINE_SEPARATORS = new RegExp(`[${String.fromCharCode(0x2028)}${String.fromCharCode(0x2029)}]`, 'g');

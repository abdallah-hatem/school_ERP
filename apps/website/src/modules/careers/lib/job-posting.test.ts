import { describe, expect, it } from 'vitest';
import { aJob } from './fixtures.test-util';
import { jobPostingJsonLd, serializeJsonLd } from './job-posting';

/*
 * The job page's `JobPosting` JSON-LD (plan T17; spec → The website → SEO): its shape, and the
 * escaping that keeps HR's text from ending the <script> block.
 */

const school = {
  name: { en: 'Example School', ar: 'مدرسة المثال' },
  address: { en: '90th Street, New Cairo', ar: 'شارع التسعين، القاهرة الجديدة' },
  logoUrl: '/school-logo-v3.png',
};
const base = 'https://careers.example.com';

describe('jobPostingJsonLd', () => {
  it('has the spec’s fields, in the page’s language', () => {
    expect(jobPostingJsonLd({ job: aJob(), locale: 'en', school, base })).toEqual({
      '@context': 'https://schema.org',
      '@type': 'JobPosting',
      title: 'Maths teacher',
      description: 'We teach maths.\n\n- Grades 7 to 9\n\n- A degree',
      identifier: { '@type': 'PropertyValue', name: 'Example School', value: 'ab12cd34' },
      datePosted: '2026-12-01T08:00:00.000Z',
      // The deadline's last moment on the school's clock (Cairo, winter: UTC+2).
      validThrough: '2026-12-20T23:59:59+02:00',
      employmentType: 'FULL_TIME',
      hiringOrganization: {
        '@type': 'Organization',
        name: 'Example School',
        logo: 'https://careers.example.com/school-logo-v3.png',
      },
      jobLocation: {
        '@type': 'Place',
        address: { '@type': 'PostalAddress', streetAddress: '90th Street, New Cairo', addressCountry: 'EG' },
      },
      directApply: true,
      totalJobOpenings: 2,
      url: 'https://careers.example.com/en/careers/ab12cd34-maths-teacher',
    });
  });

  it('Arabic: the Arabic texts, the English one where Arabic is missing', () => {
    const data = jobPostingJsonLd({ job: aJob(), locale: 'ar', school, base })!;
    expect(data.title).toBe('معلم رياضيات');
    expect(data.description).toBe('ندرّس الرياضيات.\n\n- A degree');
    expect(data.url).toBe('https://careers.example.com/ar/careers/ab12cd34-maths-teacher');
    expect((data.hiringOrganization as Record<string, unknown>).name).toBe('مدرسة المثال');
    // Part of it is in Arabic: the page's language stands, no inLanguage.
    expect(data).not.toHaveProperty('inLanguage');
  });

  it('a text only in the other language says so with inLanguage', () => {
    const job = aJob({ description: { en: null, ar: 'ندرّس الرياضيات.' }, requirements: { en: null, ar: '- شهادة جامعية' } });
    const data = jobPostingJsonLd({ job, locale: 'en', school, base })!;
    expect(data.description).toBe('ندرّس الرياضيات.\n\n- شهادة جامعية');
    expect(data.inLanguage).toBe('ar');
    expect(jobPostingJsonLd({ job: aJob(), locale: 'en', school, base })).not.toHaveProperty('inLanguage');
  });

  it('validThrough on the night the clocks go back (last Thursday of October) ends at 23:59:59+02:00', () => {
    // 24:00 becomes 23:00: the last hour comes twice and the day ends on winter time.
    expect(jobPostingJsonLd({ job: aJob({ deadline: '2026-10-29' }), locale: 'en', school, base })!.validThrough).toBe(
      '2026-10-29T23:59:59+02:00',
    );
    // The eve of the spring change (the clock jumps at Friday's midnight) still ends on winter time.
    expect(jobPostingJsonLd({ job: aJob({ deadline: '2026-04-23' }), locale: 'en', school, base })!.validThrough).toBe(
      '2026-04-23T23:59:59+02:00',
    );
    expect(jobPostingJsonLd({ job: aJob({ deadline: '2026-04-24' }), locale: 'en', school, base })!.validThrough).toBe(
      '2026-04-24T23:59:59+03:00',
    );
  });

  it('validThrough follows Cairo’s summer time; no deadline → no validThrough', () => {
    expect(jobPostingJsonLd({ job: aJob({ deadline: '2027-07-15' }), locale: 'en', school, base })!.validThrough).toBe(
      '2027-07-15T23:59:59+03:00',
    );
    expect(jobPostingJsonLd({ job: aJob({ deadline: null }), locale: 'en', school, base })).not.toHaveProperty('validThrough');
  });

  it('every part-time system is PART_TIME', () => {
    for (const employmentType of ['PART_TIME_4', 'PART_TIME_3', 'PART_TIME_2'] as const) {
      expect(jobPostingJsonLd({ job: aJob({ employmentType }), locale: 'en', school, base })!.employmentType).toBe('PART_TIME');
    }
  });

  it('no logo, no address, no PUBLIC_BASE_URL: those fields are left out, never guessed', () => {
    const data = jobPostingJsonLd({
      job: aJob(),
      locale: 'en',
      school: { ...school, logoUrl: null, address: { en: null, ar: null } },
      base: null,
    })!;
    expect(data).not.toHaveProperty('url');
    expect(data.hiringOrganization).toEqual({ '@type': 'Organization', name: 'Example School' });
    expect(data.jobLocation).toEqual({ '@type': 'Place', address: { '@type': 'PostalAddress', addressCountry: 'EG' } });
  });

  it('a closed job carries none', () => {
    expect(
      jobPostingJsonLd({ job: aJob({ status: 'CLOSED', closedAt: '2026-12-03T10:00:00.000Z' }), locale: 'en', school, base }),
    ).toBeNull();
  });
});

describe('serializeJsonLd', () => {
  it('escapes what could end the <script> block or a line, and stays the same JSON', () => {
    const data = {
      title: '</script><script>alert(1)</script>',
      note: 'a & b > c',
      line: `x${String.fromCharCode(0x2028)}y${String.fromCharCode(0x2029)}z`,
    };
    const out = serializeJsonLd(data);
    expect(out).not.toMatch(/[<>&]/);
    expect(out).not.toContain(String.fromCharCode(0x2028));
    expect(out).not.toContain(String.fromCharCode(0x2029));
    expect(out).toContain('\\u003c/script\\u003e');
    expect(out).toContain('\\u2028');
    expect(JSON.parse(out)).toEqual(data);
  });
});

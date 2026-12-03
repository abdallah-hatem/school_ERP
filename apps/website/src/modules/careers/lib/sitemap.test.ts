import { describe, expect, it } from 'vitest';
import { aJob } from './fixtures.test-util';
import { careersSitemap } from './sitemap';

/* The sitemap (plan T17): the careers list and every open job, in both languages, with hreflang pairs. */

const base = 'https://careers.example.com';

describe('careersSitemap', () => {
  it('lists the careers page and each open job in English and Arabic, each naming its pair', () => {
    const second = aJob({ publicId: 'zz99yy88', slug: 'nurse', publishedAt: '2026-11-20T09:00:00.000Z' });
    const entries = careersSitemap({}, base, [aJob(), second]);
    expect(entries.map((e) => e.url)).toEqual([
      'https://careers.example.com/en/careers',
      'https://careers.example.com/ar/careers',
      'https://careers.example.com/en/careers/ab12cd34-maths-teacher',
      'https://careers.example.com/ar/careers/ab12cd34-maths-teacher',
      'https://careers.example.com/en/careers/zz99yy88-nurse',
      'https://careers.example.com/ar/careers/zz99yy88-nurse',
    ]);
    expect(entries[3]).toEqual({
      url: 'https://careers.example.com/ar/careers/ab12cd34-maths-teacher',
      lastModified: '2026-12-01T08:00:00.000Z',
      alternates: {
        languages: {
          en: 'https://careers.example.com/en/careers/ab12cd34-maths-teacher',
          ar: 'https://careers.example.com/ar/careers/ab12cd34-maths-teacher',
        },
      },
    });
    expect(entries[0]).not.toHaveProperty('lastModified');
  });

  it('no jobs: the careers page only', () => {
    expect(careersSitemap({}, base, []).map((e) => e.url)).toEqual([
      'https://careers.example.com/en/careers',
      'https://careers.example.com/ar/careers',
    ]);
  });

  it('empty while indexing is off (WEBSITE_NOINDEX)', () => {
    expect(careersSitemap({ WEBSITE_NOINDEX: '1' }, base, [aJob()])).toEqual([]);
  });
});

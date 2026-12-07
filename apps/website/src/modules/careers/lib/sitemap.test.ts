import { describe, expect, it, vi } from 'vitest';
import { ErpError } from '@/lib/erp/erp';
import { aJob } from './fixtures.test-util';
import { careersSitemap, sitemapResponse, sitemapXml } from './sitemap';

/*
 * The sitemap (plan T17): the careers list and every open job, in both languages, with hreflang
 * pairs and x-default; 503 with Retry-After while the ERP is down.
 */

const base = 'https://careers.example.com';

describe('careersSitemap', () => {
  it('lists the careers page and each open job in English and Arabic, each naming its pairs and x-default', () => {
    const second = aJob({ publicId: 'zz99yy88', slug: 'nurse', publishedAt: '2026-11-20T09:00:00.000Z' });
    const entries = careersSitemap({}, base, 'ar', [aJob(), second]);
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
      languages: {
        en: 'https://careers.example.com/en/careers/ab12cd34-maths-teacher',
        ar: 'https://careers.example.com/ar/careers/ab12cd34-maths-teacher',
        'x-default': 'https://careers.example.com/ar/careers/ab12cd34-maths-teacher',
      },
    });
    expect(entries[0]).not.toHaveProperty('lastModified');
    expect(careersSitemap({}, base, 'en', [])[1]!.languages['x-default']).toBe('https://careers.example.com/en/careers');
  });

  it('no jobs: the careers page only', () => {
    expect(careersSitemap({}, base, 'en', []).map((e) => e.url)).toEqual([
      'https://careers.example.com/en/careers',
      'https://careers.example.com/ar/careers',
    ]);
  });

  it('empty while indexing is off (WEBSITE_NOINDEX)', () => {
    expect(careersSitemap({ WEBSITE_NOINDEX: '1' }, base, 'en', [aJob()])).toEqual([]);
  });
});

describe('sitemapXml', () => {
  it('writes each entry as <url> with its loc, xhtml:link pairs and lastmod, escaped', () => {
    const out = sitemapXml([
      {
        url: 'https://x.example/en/careers?a=1&b=2',
        lastModified: '2026-12-01T08:00:00.000Z',
        languages: { en: 'https://x.example/en', 'x-default': 'https://x.example/en' },
      },
    ]);
    expect(out).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">');
    expect(out).toContain('<loc>https://x.example/en/careers?a=1&amp;b=2</loc>');
    expect(out).toContain('<xhtml:link rel="alternate" hreflang="x-default" href="https://x.example/en" />');
    expect(out).toContain('<lastmod>2026-12-01T08:00:00.000Z</lastmod>');
    expect(out).not.toMatch(/&(?!amp;)/);
  });
});

describe('sitemapResponse', () => {
  const deps = { env: {}, base, defaultLocale: async () => 'en' as const, openJobs: async () => [aJob()] };

  it('the open jobs as XML', async () => {
    const res = await sitemapResponse(deps);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^application\/xml/);
    expect(await res.text()).toContain('<loc>https://careers.example.com/ar/careers/ab12cd34-maths-teacher</loc>');
  });

  it('no PUBLIC_BASE_URL, or indexing off: an empty sitemap, without asking the ERP', async () => {
    const openJobs = vi.fn(deps.openJobs);
    for (const over of [{ base: null }, { env: { WEBSITE_NOINDEX: '1' } }]) {
      const res = await sitemapResponse({ ...deps, openJobs, ...over });
      expect(res.status).toBe(200);
      expect(await res.text()).not.toContain('<url>');
    }
    expect(openJobs).not.toHaveBeenCalled();
  });

  it('the ERP down: 503 with Retry-After (its hint, else 300 s), never a 500', async () => {
    const down = await sitemapResponse({
      ...deps,
      openJobs: async () => {
        throw new ErpError('ERP_UNAVAILABLE', 503, { reason: 'timeout' });
      },
    });
    expect(down.status).toBe(503);
    expect(down.headers.get('retry-after')).toBe('300');
    const busy = await sitemapResponse({
      ...deps,
      openJobs: async () => {
        throw new ErpError('TOO_MANY_REQUESTS', 429, { retryAfterSeconds: 30 });
      },
    });
    expect(busy.status).toBe(503);
    expect(busy.headers.get('retry-after')).toBe('30');
  });

  it('a failure that isn’t the ERP’s is thrown', async () => {
    const bug = new Error('bug');
    await expect(
      sitemapResponse({
        ...deps,
        openJobs: async () => {
          throw bug;
        },
      }),
    ).rejects.toBe(bug);
  });
});

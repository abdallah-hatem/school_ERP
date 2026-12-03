import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErpError } from './erp';
import {
  createSchoolProfileCache,
  defaultLanguage,
  fromErp,
  getSchoolProfile,
  logoPath,
  PLACEHOLDER_SCHOOL_PROFILE,
  PROFILE_FRESH_MS,
  PROFILE_RETRY_AFTER_FAILURE_MS,
  PROFILE_STALE_MAX_MS,
  type SchoolProfile,
} from './school-profile';

/*
 * The school profile: its source picked from env (the ERP when configured, placeholders without),
 * and its own cache — at most one ERP call a minute however many requests (the proxy's included),
 * single-flight, the last profile served through a failure, a 5 s pause after one.
 */

afterEach(() => {
  vi.unstubAllEnvs();
});

const profile = (en: string): SchoolProfile => ({ ...PLACEHOLDER_SCHOOL_PROFILE, name: { en, ar: en } });
const down = () => new ErpError('ERP_UNAVAILABLE', 503, { reason: 'network' });

describe('school profile: from the ERP', () => {
  it('the logo becomes a versioned address on the website’s own origin', () => {
    const erp = {
      name: { en: 'A', ar: 'ب' },
      defaultLanguage: 'ar' as const,
      logo: { version: 'v42' },
      address: { en: null, ar: null },
      careersIntro: { en: null, ar: null },
      privacyNotice: { en: 'n', ar: 'ن', version: 1, retentionMonths: 12 },
      captcha: { enabled: false },
      limits: { submissionsPerIpPerHour: 80, submissionsPerIpEmailPerHour: 3 },
    };
    const p = fromErp(erp);
    expect(p.logoVersion).toBe('v42');
    expect(p.logoUrl).toBe('/school-logo-v42.png');
    expect(p.limits.submissionsPerIpPerHour).toBe(80);
    expect('logo' in p).toBe(false);
    expect(fromErp({ ...erp, logo: null })).toMatchObject({ logoVersion: null, logoUrl: null });
    expect(logoPath('x')).toBe('/school-logo-x.png');
  });

  it('without an ERP configured: the placeholders (never a real school’s name)', async () => {
    vi.stubEnv('ERP_INTERNAL_URL', '');
    expect(await getSchoolProfile('1.2.3.4')).toBe(PLACEHOLDER_SCHOOL_PROFILE);
    expect(PLACEHOLDER_SCHOOL_PROFILE.name).toEqual({ en: 'School name', ar: 'اسم المدرسة' });
  });

  it('the default language falls back when the ERP can’t say', async () => {
    vi.stubEnv('ERP_INTERNAL_URL', 'http://127.0.0.1:9');
    vi.stubEnv('ERP_SERVICE_KEY', 'x'.repeat(40));
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('fetch failed'))));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await defaultLanguage('1.2.3.4')).toBe('en');
    } finally {
      vi.unstubAllGlobals();
      errors.mockRestore();
    }
  });
});

describe('school profile: the cache', () => {
  function clock() {
    let t = 1_000_000;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  }

  it('one ERP call per minute, however many requests', async () => {
    const c = clock();
    const load = vi.fn(async () => profile('A'));
    const get = createSchoolProfileCache(load, c.now);
    for (let i = 0; i < 50; i++) await get('1.2.3.4');
    expect(load).toHaveBeenCalledTimes(1);
    c.advance(PROFILE_FRESH_MS - 1);
    await get();
    expect(load).toHaveBeenCalledTimes(1);
    c.advance(1);
    await get();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('single-flight: concurrent requests share one call; the visitor who missed is the one sent', async () => {
    let release!: (p: SchoolProfile) => void;
    const load = vi.fn(() => new Promise<SchoolProfile>((r) => (release = r)));
    const get = createSchoolProfileCache(load, clock().now);
    const all = Promise.all([get('1.1.1.1'), get('2.2.2.2'), get('3.3.3.3')]);
    release(profile('A'));
    expect((await all).map((p) => p.name.en)).toEqual(['A', 'A', 'A']);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('1.1.1.1');
  });

  it('a failure with a recent profile: the last profile is served (up to an hour)', async () => {
    const c = clock();
    const load = vi.fn<(ip: string | null) => Promise<SchoolProfile>>().mockResolvedValueOnce(profile('A')).mockRejectedValue(down());
    const get = createSchoolProfileCache(load, c.now);
    await get();
    c.advance(PROFILE_FRESH_MS + 1);
    expect((await get()).name.en).toBe('A');
    c.advance(PROFILE_STALE_MAX_MS);
    await expect(get()).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
  });

  it('after a failure the ERP isn’t asked again for 5 s (no request waits on a dead ERP)', async () => {
    const c = clock();
    const load = vi.fn<(ip: string | null) => Promise<SchoolProfile>>().mockRejectedValue(down());
    const get = createSchoolProfileCache(load, c.now);
    await expect(get()).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
    await expect(get()).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
    expect(load).toHaveBeenCalledTimes(1);
    c.advance(PROFILE_RETRY_AFTER_FAILURE_MS);
    load.mockResolvedValueOnce(profile('B'));
    expect((await get()).name.en).toBe('B');
    expect(load).toHaveBeenCalledTimes(2);
  });
});

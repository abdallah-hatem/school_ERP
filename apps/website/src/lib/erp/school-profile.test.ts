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
  type LoadedProfile,
  type SchoolProfile,
} from './school-profile';

/*
 * The school profile: its source picked from env (the ERP when configured, placeholders without),
 * and its own cache — at most one ERP call a minute however many requests (the proxy's included),
 * single-flight, the last profile served through a failure, a 5 s pause after one, and
 * stale-while-revalidate: a servable profile never waits on the ERP (T19 review).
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
    const load = vi.fn(async () => ({ profile: profile('A'), fetchedAt: c.now() }));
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
    let release!: (p: LoadedProfile) => void;
    const load = vi.fn(() => new Promise<LoadedProfile>((r) => (release = r)));
    const c = clock();
    const get = createSchoolProfileCache(load, c.now);
    const all = Promise.all([get('1.1.1.1'), get('2.2.2.2'), get('3.3.3.3')]);
    release({ profile: profile('A'), fetchedAt: c.now() });
    expect((await all).map((p) => p.name.en)).toEqual(['A', 'A', 'A']);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('1.1.1.1');
  });

  it('a failure with a recent profile: the last profile is served (up to an hour)', async () => {
    const c = clock();
    const load = vi
      .fn<(ip: string | null) => Promise<LoadedProfile>>()
      .mockResolvedValueOnce({ profile: profile('A'), fetchedAt: c.now() })
      .mockRejectedValue(down());
    const get = createSchoolProfileCache(load, c.now);
    await get();
    c.advance(PROFILE_FRESH_MS + 1);
    expect((await get()).name.en).toBe('A');
    c.advance(PROFILE_STALE_MAX_MS);
    await expect(get()).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
  });

  it('the hour counts from when the ERP answered, not from when the data cache handed the answer over', async () => {
    const c = clock();
    const erpAnsweredAt = c.now();
    c.advance(PROFILE_STALE_MAX_MS - 10_000);
    // The data cache serves a 59-minute-old answer (its refresh failing), then the ERP stays down.
    const load = vi
      .fn<(ip: string | null) => Promise<LoadedProfile>>()
      .mockResolvedValueOnce({ profile: profile('A'), fetchedAt: erpAnsweredAt })
      .mockRejectedValue(down());
    const get = createSchoolProfileCache(load, c.now);
    expect((await get()).name.en).toBe('A');
    c.advance(10_000);
    await expect(get()).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
  });

  it('a fresh memo of an answer over an hour old is not served', async () => {
    const c = clock();
    const load = vi.fn(async () => ({ profile: profile('A'), fetchedAt: c.now() - PROFILE_STALE_MAX_MS }));
    const get = createSchoolProfileCache(load, c.now);
    await get();
    await get();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('after a failure the ERP isn’t asked again for 5 s (no request waits on a dead ERP)', async () => {
    const c = clock();
    const load = vi.fn<(ip: string | null) => Promise<LoadedProfile>>().mockRejectedValue(down());
    const get = createSchoolProfileCache(load, c.now);
    await expect(get()).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
    await expect(get()).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
    expect(load).toHaveBeenCalledTimes(1);
    c.advance(PROFILE_RETRY_AFTER_FAILURE_MS);
    load.mockResolvedValueOnce({ profile: profile('B'), fetchedAt: c.now() });
    expect((await get()).name.en).toBe('B');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('stale-while-revalidate: past its minute the profile is served at once, the refresh runs behind', async () => {
    const c = clock();
    let release!: (p: LoadedProfile) => void;
    const load = vi
      .fn<(ip: string | null) => Promise<LoadedProfile>>()
      .mockResolvedValueOnce({ profile: profile('A'), fetchedAt: c.now() })
      // The refresh hangs (an ERP timing out) until released.
      .mockImplementationOnce(() => new Promise<LoadedProfile>((r) => (release = r)));
    const get = createSchoolProfileCache(load, c.now);
    await get();
    c.advance(PROFILE_FRESH_MS + 1);
    // Answered with the last profile while the ERP hasn't answered: no wait on its timeout.
    expect((await get('1.2.3.4')).name.en).toBe('A');
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith('1.2.3.4');
    // Others meanwhile get it too, without a second call (single-flight).
    expect((await get()).name.en).toBe('A');
    expect(load).toHaveBeenCalledTimes(2);
    // The refresh lands: the next request sees the new profile, with no further call.
    release({ profile: profile('B'), fetchedAt: c.now() });
    await vi.waitFor(async () => expect((await get()).name.en).toBe('B'));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('a background refresh that fails: still served, no error reaches the visitor, the next try after 5 s', async () => {
    const c = clock();
    const load = vi
      .fn<(ip: string | null) => Promise<LoadedProfile>>()
      .mockResolvedValueOnce({ profile: profile('A'), fetchedAt: c.now() })
      .mockRejectedValue(down());
    const get = createSchoolProfileCache(load, c.now);
    await get();
    c.advance(PROFILE_FRESH_MS);
    expect((await get()).name.en).toBe('A');
    expect(load).toHaveBeenCalledTimes(2);
    // Let the failed refresh settle, then ask within the 5 s pause: served, no call.
    await new Promise((r) => setTimeout(r, 0));
    c.advance(PROFILE_RETRY_AFTER_FAILURE_MS - 1);
    expect((await get()).name.en).toBe('A');
    expect(load).toHaveBeenCalledTimes(2);
    c.advance(1);
    expect((await get()).name.en).toBe('A');
    expect(load).toHaveBeenCalledTimes(3);
  });
});

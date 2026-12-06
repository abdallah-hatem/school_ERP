import { describe, expect, it, vi } from 'vitest';
import { ErpError, type ErpLogo } from './erp';
import { createLogoServer, logoResponse } from './school-logo';

/*
 * The logo at `/school-logo-<version>.png`: the ERP's bytes under their own version only, cached
 * for ever; a version the profile doesn't name is a 404 without asking the ERP; never the ERP's
 * address.
 */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]);

function setup(current: string | null, fetched: ErpLogo | null | Error = { version: current ?? 'x', png: PNG }) {
  const logo = vi.fn<(ip: string | null) => Promise<ErpLogo | null>>(async () => {
    if (fetched instanceof Error) throw fetched;
    return fetched;
  });
  const profile = vi.fn(async () => ({ logoVersion: current }));
  const serve = createLogoServer({ profile, client: () => ({ logo }) });
  return { serve, logo, profile };
}

describe('school logo', () => {
  it('the current version: the bytes, fetched once, with the visitor’s IP', async () => {
    const { serve, logo } = setup('v1');
    expect(await serve('v1', '1.2.3.4')).toEqual({ kind: 'png', png: PNG });
    expect(await serve('v1', '5.6.7.8')).toEqual({ kind: 'png', png: PNG });
    expect(logo).toHaveBeenCalledTimes(1);
    expect(logo).toHaveBeenCalledWith('1.2.3.4');
  });

  it('a version the profile doesn’t name, or not a token: 404 without asking the ERP', async () => {
    const { serve, logo } = setup('v1');
    expect(await serve('v0', null)).toEqual({ kind: 'not-found' });
    expect(await serve('../../etc/passwd', null)).toEqual({ kind: 'not-found' });
    expect(await serve('a'.repeat(200), null)).toEqual({ kind: 'not-found' });
    expect(logo).not.toHaveBeenCalled();
  });

  it('no logo: 404', async () => {
    expect(await setup(null).serve('v1', null)).toEqual({ kind: 'not-found' });
    expect(await setup('v1', null).serve('v1', null)).toEqual({ kind: 'not-found' });
  });

  it('the ERP’s bytes are of another version (the logo just changed): never served under this one', async () => {
    expect(await setup('v1', { version: 'v2', png: PNG }).serve('v1', null)).toEqual({ kind: 'not-found' });
  });

  it('the ERP unavailable: 503', async () => {
    expect(await setup('v1', new ErpError('ERP_UNAVAILABLE', 503, { reason: 'timeout' })).serve('v1', null)).toEqual({
      kind: 'unavailable',
    });
  });

  it('the answer: a PNG cached for ever; a 404 or 503 never cached', async () => {
    const res = logoResponse({ kind: 'png', png: PNG });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    expect(logoResponse({ kind: 'not-found' }).status).toBe(404);
    expect(logoResponse({ kind: 'not-found' }).headers.get('cache-control')).toBe('no-store');
    expect(logoResponse({ kind: 'unavailable' }).status).toBe(503);
  });
});

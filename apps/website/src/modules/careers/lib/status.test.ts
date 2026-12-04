import { describe, expect, it } from 'vitest';
import { isErpUnavailableDigest } from '@/shared/lib/unavailable';
import { ErpError } from '@/lib/erp';
import { minutesToWait, retryAfterHeader, sitePath } from './status';

describe('minutesToWait (the 429 page’s N, G-12)', () => {
  it('whole minutes, rounded up, never 0', () => {
    expect(minutesToWait(1)).toBe(1);
    expect(minutesToWait(60)).toBe(1);
    expect(minutesToWait(61)).toBe(2);
    expect(minutesToWait(3599)).toBe(60);
    expect(minutesToWait(0)).toBe(1);
    expect(minutesToWait(-5)).toBe(1);
    expect(minutesToWait(Number.NaN)).toBe(1);
  });
});

describe('retryAfterHeader', () => {
  it('whole seconds, at least 1', () => {
    expect(retryAfterHeader(60)).toBe('60');
    expect(retryAfterHeader(1.2)).toBe('2');
    expect(retryAfterHeader(0)).toBe('1');
    expect(retryAfterHeader(Number.POSITIVE_INFINITY)).toBe('1');
  });
});

describe('sitePath', () => {
  it('a path on this site, or null', () => {
    expect(sitePath('/en/careers?page=2')).toBe('/en/careers?page=2');
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:x', '']) expect(sitePath(bad), bad).toBeNull();
  });
});

describe('the ERP unavailable, seen by an error boundary', () => {
  it('ErpError carries the ERP_UNAVAILABLE digest Next keeps; the contract’s answers carry none', () => {
    const down = new ErpError('ERP_UNAVAILABLE', 503, { reason: 'stale' });
    expect(down.digest).toBe('ERP_UNAVAILABLE;stale');
    expect(isErpUnavailableDigest(down.digest)).toBe(true);
    expect(new ErpError('JOB_NOT_FOUND', 404).digest).toBeUndefined();
    expect(isErpUnavailableDigest(undefined)).toBe(false);
    expect(isErpUnavailableDigest('1234567')).toBe(false);
    expect(isErpUnavailableDigest('NEXT_HTTP_ERROR_FALLBACK;404')).toBe(false);
  });
});

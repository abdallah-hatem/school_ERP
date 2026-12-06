import { describe, expect, it, vi } from 'vitest';
import { ErpError } from '@/lib/erp/erp';
import { aJob } from './fixtures.test-util';
import { listPageRedirect, resolveJobRoute } from './routes';

/*
 * The careers routes' decisions (plan T17): a job's address → the job, a 308 to its own address, or
 * a 404 — and an unavailable ERP is never a 404. The list's page past its last → the last page.
 */

describe('resolveJobRoute', () => {
  const job = aJob();

  it('the job’s own address: the job, asked for by its public id', async () => {
    const fetchJob = vi.fn(async () => job);
    await expect(resolveJobRoute('en', 'ab12cd34-maths-teacher', fetchJob)).resolves.toEqual({ kind: 'ok', job });
    expect(fetchJob).toHaveBeenCalledWith('ab12cd34');
  });

  it('a missing or wrong slug answers 308 to the job’s own address', async () => {
    const fetchJob = async () => job;
    for (const segment of ['ab12cd34', 'ab12cd34-', 'ab12cd34-old-title']) {
      await expect(resolveJobRoute('ar', segment, fetchJob), segment).resolves.toEqual({
        kind: 'redirect',
        to: '/ar/careers/ab12cd34-maths-teacher',
        job,
      });
    }
  });

  it('an uppercase public id answers 308 to the lowercase address', async () => {
    const fetchJob = vi.fn(async () => job);
    await expect(resolveJobRoute('en', 'AB12CD34-maths-teacher', fetchJob)).resolves.toEqual({
      kind: 'redirect',
      to: '/en/careers/ab12cd34-maths-teacher',
      job,
    });
    expect(fetchJob).toHaveBeenCalledWith('ab12cd34');
  });

  it('not a job’s address: not found, without asking the ERP', async () => {
    const fetchJob = vi.fn(async () => job);
    await expect(resolveJobRoute('en', 'privacy', fetchJob)).resolves.toEqual({ kind: 'not-found' });
    expect(fetchJob).not.toHaveBeenCalled();
  });

  it('the ERP’s JOB_NOT_FOUND: not found', async () => {
    const fetchJob = async () => {
      throw new ErpError('JOB_NOT_FOUND', 404);
    };
    await expect(resolveJobRoute('en', 'ab12cd34-maths-teacher', fetchJob)).resolves.toEqual({ kind: 'not-found' });
  });

  it('ERP_UNAVAILABLE is thrown again, never turned into a 404', async () => {
    const down = new ErpError('ERP_UNAVAILABLE', 503, { reason: 'timeout' });
    await expect(
      resolveJobRoute('en', 'ab12cd34-maths-teacher', async () => {
        throw down;
      }),
    ).rejects.toBe(down);
    const other = new Error('boom');
    await expect(
      resolveJobRoute('en', 'ab12cd34-maths-teacher', async () => {
        throw other;
      }),
    ).rejects.toBe(other);
  });
});

describe('listPageRedirect', () => {
  it('a page past the last → the last page; page 1 and a page with jobs stay', () => {
    expect(listPageRedirect('en', 5, { items: [], total: 45, limit: 20 })).toBe('/en/careers?page=3');
    expect(listPageRedirect('ar', 2, { items: [], total: 20, limit: 20 })).toBe('/ar/careers');
    expect(listPageRedirect('en', 2, { items: [], total: 0, limit: 20 })).toBe('/en/careers');
    expect(listPageRedirect('en', 1, { items: [], total: 0, limit: 20 })).toBeNull();
    expect(listPageRedirect('en', 3, { items: [aJob()], total: 41, limit: 20 })).toBeNull();
  });
});

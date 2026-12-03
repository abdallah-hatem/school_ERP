import { describe, expect, it, vi } from 'vitest';
import type { WebsiteJobsPage } from '@school-erp/shared';
import { walkOpenJobs } from './all-jobs';
import { aJob } from './fixtures.test-util';

/* The sitemap's walk through the ERP's pages of open jobs (plan T17). */

const jobs = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => aJob({ publicId: `job${String(from + i).padStart(5, '0')}` }));

describe('walkOpenJobs', () => {
  it('reads every page of 50 until the total, in order', async () => {
    const total = 120;
    const fetchPage = vi.fn(async (page: number, limit: number): Promise<WebsiteJobsPage> => ({
      items: jobs((page - 1) * limit, Math.max(0, Math.min(limit, total - (page - 1) * limit))),
      total,
      page,
      limit,
    }));
    const all = await walkOpenJobs(fetchPage);
    expect(all).toHaveLength(120);
    expect(all[0]!.publicId).toBe('job00000');
    expect(all[119]!.publicId).toBe('job00119');
    expect(fetchPage.mock.calls).toEqual([
      [1, 50],
      [2, 50],
      [3, 50],
    ]);
  });

  it('stops at an empty page (the list got shorter while walking)', async () => {
    const fetchPage = vi.fn(async (page: number): Promise<WebsiteJobsPage> => ({
      items: page === 1 ? jobs(0, 50) : [],
      total: 200,
      page,
      limit: 50,
    }));
    expect(await walkOpenJobs(fetchPage)).toHaveLength(50);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('one short page: one request', async () => {
    const fetchPage = vi.fn(async (page: number): Promise<WebsiteJobsPage> => ({ items: jobs(0, 3), total: 3, page, limit: 50 }));
    expect(await walkOpenJobs(fetchPage)).toHaveLength(3);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });
});

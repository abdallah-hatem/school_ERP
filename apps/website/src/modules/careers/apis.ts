import 'server-only';
import { cache } from 'react';
import { WEBSITE_JOBS_PAGE, type WebsiteJobDetail, type WebsiteJobsPage, type WebsiteJobSummary } from '@school-erp/shared';
import { erp } from '@/lib/erp';
import { requestVisitorIp } from '@/lib/request-visitor';

/*
 * The careers pages' reads from the ERP, through the one client (`lib/erp.ts`: 60 s data cache,
 * validated answers, the visitor's IP as `X-Applicant-Ip`). `cache` so a page and its metadata
 * share one read per request. An unavailable ERP throws `ErpError` (`ERP_UNAVAILABLE`), shown as
 * the error page (T19 words it "careers unavailable"); an unknown job throws `JOB_NOT_FOUND`.
 */

/** The list's page size: the contract's default (20). */
export const JOBS_PER_PAGE = WEBSITE_JOBS_PAGE.defaultLimit;

/** One page of open jobs, newest published first (the ERP pages; nothing is paged here). */
export const openJobsPage = cache(async (page: number): Promise<WebsiteJobsPage> => {
  return erp().jobs({ page, limit: JOBS_PER_PAGE }, await requestVisitorIp());
});

/** One job (open, or closed within 30 days); `JOB_NOT_FOUND` otherwise. */
export const jobByPublicId = cache(async (publicId: string): Promise<WebsiteJobDetail> => {
  return erp().job(publicId, await requestVisitorIp());
});

/** Every open job, for the sitemap: the ERP's pages of 50 until its total. */
export async function allOpenJobs(): Promise<WebsiteJobSummary[]> {
  const ip = await requestVisitorIp();
  const all: WebsiteJobSummary[] = [];
  for (let page = 1; page <= WEBSITE_JOBS_PAGE.maxPage; page++) {
    const answer = await erp().jobs({ page, limit: WEBSITE_JOBS_PAGE.maxLimit }, ip);
    all.push(...answer.items);
    if (answer.items.length === 0 || page * answer.limit >= answer.total) break;
  }
  return all;
}

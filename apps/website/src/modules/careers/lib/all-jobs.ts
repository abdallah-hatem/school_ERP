import { WEBSITE_JOBS_PAGE, type WebsiteJobsPage, type WebsiteJobSummary } from '@school-erp/shared';

/**
 * Every open job (for the sitemap), read through the ERP's pages of 50 until its total — or an
 * empty page, or the contract's last page — whichever comes first (`all-jobs.test.ts`).
 */
export async function walkOpenJobs(fetchPage: (page: number, limit: number) => Promise<WebsiteJobsPage>): Promise<WebsiteJobSummary[]> {
  const all: WebsiteJobSummary[] = [];
  for (let page = 1; page <= WEBSITE_JOBS_PAGE.maxPage; page++) {
    const answer = await fetchPage(page, WEBSITE_JOBS_PAGE.maxLimit);
    all.push(...answer.items);
    if (answer.items.length === 0 || page * answer.limit >= answer.total) break;
  }
  return all;
}

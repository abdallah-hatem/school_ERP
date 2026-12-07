import type { WebsiteJobDetail, WebsiteJobsPage } from '@school-erp/shared';
import { isErpError } from '@/lib/erp/erp';
import type { Locale } from '@/shared/i18n/config';
import { jobPath, listPath, pageCount, parseJobSegment } from './jobs';

/*
 * What the two careers routes do with an address, apart from Next (`routes.test.ts`): which job,
 * which redirect, which 404. The route files only turn the answer into `notFound()` / a redirect.
 */

export type JobRouteOutcome =
  | { kind: 'not-found' }
  /** The job's own address differs (a wrong or missing slug, an uppercase id): 308 there. */
  | { kind: 'redirect'; to: string; job: WebsiteJobDetail }
  | { kind: 'ok'; job: WebsiteJobDetail };

/**
 * `/<lang>/careers/<segment>`: not a job's address, or the ERP's `JOB_NOT_FOUND` → not found; any
 * other failure (the ERP unavailable, above all) is thrown — the error page, never a 404 that would
 * tell a crawler the job is gone.
 */
export async function resolveJobRoute(
  locale: Locale,
  segment: string,
  fetchJob: (publicId: string) => Promise<WebsiteJobDetail>,
  /** The page's own address for the job: the job page, or its apply / thanks page (T18). */
  pathOf: (locale: Locale, job: WebsiteJobDetail) => string = jobPath,
): Promise<JobRouteOutcome> {
  const ref = parseJobSegment(segment);
  if (!ref) return { kind: 'not-found' };
  let job: WebsiteJobDetail;
  try {
    job = await fetchJob(ref.publicId.toLowerCase());
  } catch (e) {
    if (isErpError(e) && e.code === 'JOB_NOT_FOUND') return { kind: 'not-found' };
    throw e;
  }
  const own = pathOf(locale, job);
  if (ref.publicId !== job.publicId || ref.slug !== job.slug) return { kind: 'redirect', to: own, job };
  return { kind: 'ok', job };
}

/**
 * The list's page past its last (the list got shorter since the link was made) → the last page's
 * address; null when the page is fine (page 1 always is, even empty).
 */
export function listPageRedirect(locale: Locale, page: number, jobs: Pick<WebsiteJobsPage, 'items' | 'total' | 'limit'>): string | null {
  if (page <= 1 || jobs.items.length > 0) return null;
  return listPath(locale, pageCount(jobs.total, jobs.limit));
}

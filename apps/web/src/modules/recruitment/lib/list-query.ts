import { JOB_LIST_SORTS, JOB_STATUSES, PAGINATION, type JobListSort, type JobStatus } from '@school-erp/shared';

/** The jobs list's state, in the URL: `?status&stageId&departmentId&search&sort&page&limit`. */
export interface JobsListQuery {
  status?: JobStatus;
  stageId?: string;
  departmentId?: string;
  search?: string;
  /** The API's order; absent = newest first (its default). */
  sort?: JobListSort;
  page: number;
  limit: number;
}

/** The orders the list offers: newest, nearest deadline, and by title in the page's language. */
export function sortOptionsFor(locale: 'en' | 'ar'): JobListSort[] {
  return ['newest', 'deadline', locale === 'ar' ? 'title_ar' : 'title_en'];
}

/** The URL's order as the page's choice: a title order follows the page's language. */
export function shownSort(sort: JobListSort | undefined, locale: 'en' | 'ar'): JobListSort {
  if (sort === 'title_en' || sort === 'title_ar') return locale === 'ar' ? 'title_ar' : 'title_en';
  return sort ?? 'newest';
}

export type SearchParamsRecord = Record<string, string | string[] | undefined>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

function positiveInt(v: string | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : fallback;
}

const uuidOrNothing = (v: string | undefined) => (v && UUID.test(v) ? v : undefined);

/** Reads the URL into a valid query; an unknown status, a malformed id or a bad page is dropped. */
export function parseJobsQuery(params: SearchParamsRecord): JobsListQuery {
  const status = one(params.status);
  const sort = one(params.sort);
  return {
    sort: sort && sort !== 'newest' && (JOB_LIST_SORTS as readonly string[]).includes(sort) ? (sort as JobListSort) : undefined,
    status: (JOB_STATUSES as readonly string[]).includes(status ?? '') ? (status as JobStatus) : undefined,
    stageId: uuidOrNothing(one(params.stageId)),
    departmentId: uuidOrNothing(one(params.departmentId)),
    search: one(params.search),
    page: positiveInt(one(params.page), PAGINATION.defaultPage),
    limit: positiveInt(one(params.limit), PAGINATION.defaultLimit, PAGINATION.maxLimit),
  };
}

/** The query string for `query`, leaving out the defaults (first page, default size). */
export function jobsQueryString(query: JobsListQuery): string {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.stageId) params.set('stageId', query.stageId);
  if (query.departmentId) params.set('departmentId', query.departmentId);
  if (query.search) params.set('search', query.search);
  if (query.sort && query.sort !== 'newest') params.set('sort', query.sort);
  if (query.page !== PAGINATION.defaultPage) params.set('page', String(query.page));
  if (query.limit !== PAGINATION.defaultLimit) params.set('limit', String(query.limit));
  const s = params.toString();
  return s ? `?${s}` : '';
}

/** How many of the search and filters are set ("Clear filters · n"). */
export function activeFilterCount(query: JobsListQuery): number {
  return [query.search, query.status, query.stageId, query.departmentId].filter(Boolean).length;
}

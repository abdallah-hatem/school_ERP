import { JOB_STATUSES, PAGINATION, type JobStatus } from '@school-erp/shared';

/** The jobs list's state, in the URL: `?status&stageId&departmentId&search&page&limit`. */
export interface JobsListQuery {
  status?: JobStatus;
  stageId?: string;
  departmentId?: string;
  search?: string;
  page: number;
  limit: number;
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
  return {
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
  if (query.page !== PAGINATION.defaultPage) params.set('page', String(query.page));
  if (query.limit !== PAGINATION.defaultLimit) params.set('limit', String(query.limit));
  const s = params.toString();
  return s ? `?${s}` : '';
}

/** How many of the search and filters are set ("Clear filters · n"). */
export function activeFilterCount(query: JobsListQuery): number {
  return [query.search, query.status, query.stageId, query.departmentId].filter(Boolean).length;
}

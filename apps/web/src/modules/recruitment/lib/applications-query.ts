import { APPLICATION_STAGES, PAGINATION, type ApplicationStage } from '@school-erp/shared';
import type { SearchParamsRecord } from './list-query';

/** A job's Applications tab, in the URL: `?stage&search&page&limit`. */
export interface ApplicationsQuery {
  stage?: ApplicationStage;
  search?: string;
  page: number;
  limit: number;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

function positiveInt(v: string | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : fallback;
}

/** Reads the URL into a valid query; an unknown stage or a bad page is dropped. */
export function parseApplicationsQuery(params: SearchParamsRecord): ApplicationsQuery {
  const stage = one(params.stage);
  return {
    stage: (APPLICATION_STAGES as readonly string[]).includes(stage ?? '') ? (stage as ApplicationStage) : undefined,
    search: one(params.search),
    page: positiveInt(one(params.page), PAGINATION.defaultPage),
    limit: positiveInt(one(params.limit), PAGINATION.defaultLimit, PAGINATION.maxLimit),
  };
}

/** The query string for `query`, leaving out the defaults (all stages, first page, default size). */
export function applicationsQueryString(query: ApplicationsQuery): string {
  const params = new URLSearchParams();
  if (query.stage) params.set('stage', query.stage);
  if (query.search) params.set('search', query.search);
  if (query.page !== PAGINATION.defaultPage) params.set('page', String(query.page));
  if (query.limit !== PAGINATION.defaultLimit) params.set('limit', String(query.limit));
  const s = params.toString();
  return s ? `?${s}` : '';
}

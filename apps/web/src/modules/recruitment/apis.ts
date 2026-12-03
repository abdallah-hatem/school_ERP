'use server';

import {
  PAGINATION,
  type Department,
  type Job,
  type JobEditInput,
  type JobInput,
  type JobReopenInput,
  type JobsPage,
  type JobTitle,
  type ListStagesQuery,
  type Stage,
  type Uuid,
} from '@school-erp/shared';
import { apiFetch } from '@/lib/api';
import { handleResponse } from '@/lib/handleResponse';
import { JOBS_TAG, LISTS_TAGS } from './lib/cache-tags';
import type { JobsListQuery } from './lib/list-query';

/*
 * Recruitment screens' endpoints (plan docs/plans/2026-12-03-recruitment-plan.md, T2's API). Reads
 * are tagged; every job write expires the jobs tag. The pickers' lists (departments, job titles,
 * stages) are HR's and core's endpoints, read here as any module may read them.
 */

const n = (value: number | undefined) => (value ? String(value) : undefined);
const jobPath = (id: Uuid) => `/recruitment/jobs/${encodeURIComponent(id)}`;

/**
 * `GET /recruitment/jobs?status&stageId&departmentId&search&page&limit` — one page of the jobs the
 * caller's scope reaches, searched, filtered and ordered (newest first) by the API.
 */
export async function GET_JOBS(query: Partial<JobsListQuery> = {}) {
  const response = await apiFetch<JobsPage>('/recruitment/jobs', {
    method: 'GET',
    params: {
      status: query.status,
      stageId: query.stageId,
      departmentId: query.departmentId,
      search: query.search || undefined,
      sort: query.sort,
      page: n(query.page),
      limit: n(query.limit),
    },
    next: { tags: [JOBS_TAG] },
  });
  return handleResponse({ response, showErrorToast: false });
}

/** `GET /recruitment/jobs/:id` — the job with its questions and texts. 404 outside the caller's scope. */
export async function GET_JOB(id: Uuid) {
  const response = await apiFetch<Job>(jobPath(id), { method: 'GET', next: { tags: [JOBS_TAG] } });
  return handleResponse({ response, showErrorToast: false });
}

/** `POST /recruitment/jobs` — a new draft (it may be incomplete; publishing checks the rest). */
export async function CREATE_JOB(body: JobInput) {
  const response = await apiFetch<Job>('/recruitment/jobs', {
    method: 'POST',
    body: body as Record<string, unknown>,
    revalidateTags: [JOBS_TAG],
  });
  return handleResponse({ response });
}

/** `PATCH /recruitment/jobs/:id` — only what is sent changes; `questions`, when sent, is the whole list. */
export async function UPDATE_JOB(id: Uuid, body: JobEditInput) {
  const response = await apiFetch<Job>(jobPath(id), {
    method: 'PATCH',
    body: body as Record<string, unknown>,
    revalidateTags: [JOBS_TAG],
  });
  return handleResponse({ response });
}

/** `DELETE /recruitment/jobs/:id` — a draft only (409 `JOB_NOT_DRAFT` otherwise). */
export async function DELETE_JOB(id: Uuid) {
  const response = await apiFetch<{ deleted: true }>(jobPath(id), { method: 'DELETE', revalidateTags: [JOBS_TAG] });
  return handleResponse({ response });
}

/** `POST /recruitment/jobs/:id/copy` — Copy as new draft, from any status (no deadline, no applications). */
export async function COPY_JOB(id: Uuid) {
  const response = await apiFetch<Job>(`${jobPath(id)}/copy`, { method: 'POST', revalidateTags: [JOBS_TAG] });
  return handleResponse({ response });
}

/** `POST /recruitment/jobs/:id/publish` — Draft → Open; already Open is a no-op. */
export async function PUBLISH_JOB(id: Uuid) {
  const response = await apiFetch<Job>(`${jobPath(id)}/publish`, { method: 'POST', revalidateTags: [JOBS_TAG] });
  return handleResponse({ response });
}

/** `POST /recruitment/jobs/:id/close` — Open → Closed by hand; already Closed is a no-op. */
export async function CLOSE_JOB(id: Uuid) {
  const response = await apiFetch<Job>(`${jobPath(id)}/close`, { method: 'POST', revalidateTags: [JOBS_TAG] });
  return handleResponse({ response });
}

/** `POST /recruitment/jobs/:id/reopen` — Closed → Open with the deadline it reopens with (empty, or today or later). */
export async function REOPEN_JOB(id: Uuid, body: JobReopenInput) {
  const response = await apiFetch<Job>(`${jobPath(id)}/reopen`, {
    method: 'POST',
    body: body as Record<string, unknown>,
    revalidateTags: [JOBS_TAG],
  });
  return handleResponse({ response });
}

/** `POST /recruitment/jobs/:id/archive` — Closed → Archived, refused while applications are in progress. */
export async function ARCHIVE_JOB(id: Uuid) {
  const response = await apiFetch<Job>(`${jobPath(id)}/archive`, { method: 'POST', revalidateTags: [JOBS_TAG] });
  return handleResponse({ response });
}

// ── The pickers' lists (HR's departments and job titles, core's stages) ─────

function listParams(query: ListStagesQuery): Record<string, string | undefined> {
  return {
    includeHidden: query.includeHidden ? 'true' : undefined,
    page: n(query.page),
    limit: n(query.limit ?? PAGINATION.defaultLimit),
    search: query.search || undefined,
    ids: query.ids?.length ? query.ids.join(',') : undefined,
  };
}

/** `GET /hr/departments` — one page (a picker's search), shown ones unless `includeHidden`. */
export async function GET_DEPARTMENTS(query: ListStagesQuery = {}) {
  const response = await apiFetch<Department[]>('/hr/departments', {
    method: 'GET',
    params: listParams(query),
    next: { tags: LISTS_TAGS },
  });
  return handleResponse({ response, showErrorToast: false });
}

/** `GET /hr/job-titles` — one page, as departments. */
export async function GET_JOB_TITLES(query: ListStagesQuery = {}) {
  const response = await apiFetch<JobTitle[]>('/hr/job-titles', {
    method: 'GET',
    params: listParams(query),
    next: { tags: LISTS_TAGS },
  });
  return handleResponse({ response, showErrorToast: false });
}

/** `GET /stages` — one page, in the school's order. */
export async function GET_STAGES(query: ListStagesQuery = {}) {
  const response = await apiFetch<Stage[]>('/stages', {
    method: 'GET',
    params: listParams(query),
    next: { tags: LISTS_TAGS },
  });
  return handleResponse({ response, showErrorToast: false });
}

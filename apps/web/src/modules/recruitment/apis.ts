'use server';

import {
  PAGINATION,
  type Application,
  type ApplicationDeleteNowInput,
  type ApplicationMoveInput,
  type ApplicationRejectInput,
  type ApplicationStage,
  type ApplicationsPage,
  type BulkRejectInput,
  type BulkRejectResult,
  type CreateEmployeeRequest,
  type Department,
  type EmployeeDraft,
  EmployeeStatus,
  type EmployeeSummary,
  type Job,
  type JobEditInput,
  type JobInput,
  type JobReopenInput,
  type JobsPage,
  type JobTitle,
  type ListStagesQuery,
  type RejectRemainingInput,
  type RejectRemainingResult,
  type SelectableApplications,
  type Stage,
  type Uuid,
} from '@school-erp/shared';
import { apiFetch } from '@/lib/api';
import { handleResponse } from '@/lib/handleResponse';
import { APPLICATIONS_TAG, EMPLOYEES_TAG, JOBS_TAG, LISTS_TAGS } from './lib/cache-tags';
import type { ApplicationsQuery } from './lib/applications-query';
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

// ── Applications (plan T5's API) ────────────────────────────────────────────
// Every application write changes its job's counts too: it expires both tags.

const applicationPath = (id: Uuid) => `/recruitment/applications/${encodeURIComponent(id)}`;
const APPLICATION_WRITE_TAGS = [APPLICATIONS_TAG, JOBS_TAG];

/**
 * `GET /recruitment/jobs/:id/applications?stage&search&page&limit` — one page of the job's
 * applications (one's own left out, G-6) and the count per stage over the whole search.
 */
export async function GET_JOB_APPLICATIONS(jobId: Uuid, query: Partial<ApplicationsQuery> = {}) {
  const response = await apiFetch<ApplicationsPage>(`${jobPath(jobId)}/applications`, {
    method: 'GET',
    params: {
      stage: query.stage,
      search: query.search || undefined,
      page: n(query.page),
      limit: n(query.limit),
    },
    next: { tags: [APPLICATIONS_TAG] },
  });
  return handleResponse({ response, showErrorToast: false });
}

/**
 * `GET /recruitment/jobs/:id/applications/selectable?stage&search` — "Select all N matching" (G-5):
 * the in-progress applications the list matches, each with its stage, at most 201, and how many in
 * all. Never cached: a selection is made from what is there now.
 */
export async function GET_SELECTABLE_APPLICATIONS(jobId: Uuid, query: { stage?: ApplicationStage; search?: string }) {
  const response = await apiFetch<SelectableApplications>(`${jobPath(jobId)}/applications/selectable`, {
    method: 'GET',
    params: { stage: query.stage, search: query.search || undefined },
    cache: 'no-store',
  });
  return handleResponse({ response, showErrorToast: false });
}

/** `GET /recruitment/applications/:id` — 404 outside the caller's reach and for their own (G-6). */
export async function GET_APPLICATION(id: Uuid) {
  const response = await apiFetch<Application>(applicationPath(id), { method: 'GET', next: { tags: [APPLICATIONS_TAG] } });
  return handleResponse({ response, showErrorToast: false });
}

// ── Hired → employee (plan T6's API, T12's screens) ─────────────────────────
// Creating or linking changes the application, its job's "hired without a record" and HR's lists.

const HIRE_WRITE_TAGS = [APPLICATIONS_TAG, JOBS_TAG, EMPLOYEES_TAG];

/**
 * `GET /recruitment/applications/:id/employee-draft` — the Add employee form's pre-fill. 409 when the
 * application can't get a record now (not Hired, already linked, archived job, deleted); 404 outside
 * the caller's reach. Never cached: it is read just before the form opens.
 */
export async function GET_EMPLOYEE_DRAFT(id: Uuid) {
  const response = await apiFetch<EmployeeDraft>(`${applicationPath(id)}/employee-draft`, { method: 'GET', cache: 'no-store' });
  return handleResponse({ response, showErrorToast: false });
}

/**
 * `POST /recruitment/applications/:id/employee` — HR's Add employee body; the employee is created and
 * linked in one transaction. HR's 400 / 409 pass through; a national ID already used names its
 * holder in `data.employee` when the caller may view them (G-24).
 */
export async function CREATE_EMPLOYEE_FROM_APPLICATION(id: Uuid, body: CreateEmployeeRequest) {
  const response = await apiFetch<Application>(`${applicationPath(id)}/employee`, {
    method: 'POST',
    body: { ...body },
    revalidateTags: HIRE_WRITE_TAGS,
  });
  return handleResponse({ response });
}

/** `POST /recruitment/applications/:id/employee-link` — an employee already in HR, linked instead (G-24). */
export async function LINK_APPLICATION_EMPLOYEE(id: Uuid, employeeId: Uuid) {
  const response = await apiFetch<Application>(`${applicationPath(id)}/employee-link`, {
    method: 'POST',
    body: { employeeId },
    revalidateTags: HIRE_WRITE_TAGS,
  });
  return handleResponse({ response });
}

/**
 * `GET /hr/employees?search&limit` — the "Link an existing employee" picker: one page of the
 * employees the caller may view, any status (a former employee is linked too), searched by the API.
 */
export async function GET_LINKABLE_EMPLOYEES(query: { search?: string; limit?: number } = {}) {
  const response = await apiFetch<EmployeeSummary[]>('/hr/employees', {
    method: 'GET',
    params: { search: query.search || undefined, limit: n(query.limit ?? PAGINATION.defaultLimit) },
    cache: 'no-store',
  });
  return handleResponse({ response, showErrorToast: false });
}

/** Whether any active employee manages people (the Add employee form's manager note): one row is enough. */
export async function GET_MANAGER_CANDIDATES() {
  const response = await apiFetch<EmployeeSummary[]>('/hr/employees', {
    method: 'GET',
    params: { status: EmployeeStatus.ACTIVE, managesPeople: 'true', limit: '1' },
    next: { tags: [EMPLOYEES_TAG] },
  });
  return handleResponse({ response, showErrorToast: false });
}

/** `POST /recruitment/applications/:id/move` — with the stage the screen showed; Interview may carry its date and place. */
export async function MOVE_APPLICATION(id: Uuid, body: ApplicationMoveInput) {
  const response = await apiFetch<Application>(`${applicationPath(id)}/move`, {
    method: 'POST',
    body: body as Record<string, unknown>,
    revalidateTags: APPLICATION_WRITE_TAGS,
  });
  return handleResponse({ response });
}

/** `POST /recruitment/applications/:id/reject` — a reason (Other needs a note, G-7). */
export async function REJECT_APPLICATION(id: Uuid, body: ApplicationRejectInput) {
  const response = await apiFetch<Application>(`${applicationPath(id)}/reject`, {
    method: 'POST',
    body: body as Record<string, unknown>,
    revalidateTags: APPLICATION_WRITE_TAGS,
  });
  return handleResponse({ response });
}

/** `POST /recruitment/applications/:id/withdraw` — the applicant said so (by phone, in person). */
export async function WITHDRAW_APPLICATION(id: Uuid, fromStage: ApplicationStage) {
  const response = await apiFetch<Application>(`${applicationPath(id)}/withdraw`, {
    method: 'POST',
    body: { fromStage },
    revalidateTags: APPLICATION_WRITE_TAGS,
  });
  return handleResponse({ response });
}

/** `POST /recruitment/applications/:id/reopen` — back to the stage it left (G-8). */
export async function REOPEN_APPLICATION(id: Uuid, fromStage: ApplicationStage) {
  const response = await apiFetch<Application>(`${applicationPath(id)}/reopen`, {
    method: 'POST',
    body: { fromStage },
    revalidateTags: APPLICATION_WRITE_TAGS,
  });
  return handleResponse({ response });
}

/** `POST /recruitment/applications/:id/notes` — append-only (no edit, no delete). */
export async function ADD_APPLICATION_NOTE(id: Uuid, text: string) {
  const response = await apiFetch<Application>(`${applicationPath(id)}/notes`, {
    method: 'POST',
    body: { text },
    revalidateTags: [APPLICATIONS_TAG],
  });
  return handleResponse({ response });
}

/** `PUT /recruitment/applications/:id/rating` — one's own 1–5 stars, or null to clear them. */
export async function RATE_APPLICATION(id: Uuid, stars: number | null) {
  const response = await apiFetch<Application>(`${applicationPath(id)}/rating`, {
    method: 'PUT',
    body: { stars },
    revalidateTags: [APPLICATIONS_TAG],
  });
  return handleResponse({ response });
}

/** `POST /recruitment/applications/:id/delete-now` — a rejected or withdrawn one, with the reason (G-23). */
export async function DELETE_APPLICATION_NOW(id: Uuid, body: ApplicationDeleteNowInput) {
  const response = await apiFetch<Application>(`${applicationPath(id)}/delete-now`, {
    method: 'POST',
    body: body as Record<string, unknown>,
    revalidateTags: APPLICATION_WRITE_TAGS,
  });
  return handleResponse({ response });
}

/** `POST /recruitment/jobs/:id/applications/reject` — bulk (G-5): at most 200, all or nothing. */
export async function BULK_REJECT_APPLICATIONS(jobId: Uuid, body: BulkRejectInput) {
  const response = await apiFetch<BulkRejectResult>(`${jobPath(jobId)}/applications/reject`, {
    method: 'POST',
    body: body as Record<string, unknown>,
    revalidateTags: APPLICATION_WRITE_TAGS,
  });
  return handleResponse({ response });
}

/**
 * `POST /recruitment/jobs/:id/applications/reject-remaining` — every application still in progress,
 * in one transaction, if there are still `expectedCount` (else 409 `APPLICATIONS_COUNT_CHANGED`).
 */
export async function REJECT_REMAINING_APPLICATIONS(jobId: Uuid, body: RejectRemainingInput) {
  const response = await apiFetch<RejectRemainingResult>(`${jobPath(jobId)}/applications/reject-remaining`, {
    method: 'POST',
    body: body as Record<string, unknown>,
    revalidateTags: APPLICATION_WRITE_TAGS,
  });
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

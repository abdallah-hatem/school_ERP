import { ErrorCode, JobStatus, schoolDayOf, type ListStagesQuery, type NamedRef, type Uuid } from '@school-erp/shared';
import type { ApiResult } from '@/lib/types';
import { notFound, redirect } from 'next/navigation';
import { cache, type ReactNode } from 'react';
import { JobStatusProvider } from './components/job-status-context';
import { can, getSession } from '@/core/auth';
import type { Locale } from '@/shared/lib/i18n';
import {
  GET_APPLICATION,
  GET_DEPARTMENTS,
  GET_EMPLOYEE_DRAFT,
  GET_JOB,
  GET_JOB_APPLICATIONS,
  GET_JOB_TITLES,
  GET_JOBS,
  GET_STAGES,
} from './apis';
import { ApplicationShell, ApplicationView } from './components/application-page';
import { ApplicationsTab } from './components/applications-tab';
import { EmployeeFromApplication } from './components/hire';
import { JobDetails } from './components/job-details';
import { JobShell } from './components/job-page';
import { parseApplicationsQuery } from './lib/applications-query';
import { JobForm } from './components/job-form';
import { JobsList } from './components/jobs-list';
import { parseJobsQuery, type SearchParamsRecord } from './lib/list-query';
import { orNotFound } from './lib/or-not-found';
import { EMPLOYEE_FORM_CLOSED_PARAM } from './lib/application-text';
import { GET_MANAGER_OPTIONS } from '@/modules/hr';
import { RecruitmentI18n } from './messages';

/**
 * Server: Recruitment → Jobs for the URL's status / stage / department / search / page — the API
 * pages, searches and filters it within the viewer's scope (owner 2026-11-21: lists are the server's).
 */
export async function JobsScreen({ locale, searchParams }: { locale: Locale; searchParams: SearchParamsRecord }) {
  const query = parseJobsQuery(searchParams);
  const user = await getSession();
  const [jobs, stage, department] = await Promise.all([
    GET_JOBS(query),
    // The filters' chosen items, by id, so their names show at once — only for who may read those lists.
    query.stageId && can(user, 'core.stages.view') ? GET_STAGES({ ids: [query.stageId], includeHidden: true }) : null,
    query.departmentId && can(user, 'hr.lists.view') ? GET_DEPARTMENTS({ ids: [query.departmentId], includeHidden: true }) : null,
  ]);
  const page = jobs.success ? jobs.data : undefined;
  return (
    <RecruitmentI18n locale={locale}>
      <JobsList
        basePath={`/${locale}/recruitment/jobs`}
        query={query}
        // The school's today (Cairo): the days left to each deadline.
        today={schoolDayOf(new Date())}
        rows={page?.items ?? []}
        total={page?.total ?? 0}
        error={!jobs.success}
        selectedStage={stage?.success ? (stage.data?.[0] ?? null) : null}
        selectedDepartment={department?.success ? (department.data?.[0] ?? null) : null}
      />
    </RecruitmentI18n>
  );
}

/** Server: a new job's form. */
export function NewJobScreen({ locale }: { locale: Locale }) {
  return (
    <RecruitmentI18n locale={locale}>
      <JobForm basePath={`/${locale}/recruitment/jobs`} today={schoolDayOf(new Date())} />
    </RecruitmentI18n>
  );
}

/** The job for one request: the edit route's layout and its page share a single GET. */
const loadJob = cache((id: Uuid) => GET_JOB(id));

const ERROR_CODES = new Set<string>(Object.values(ErrorCode));

/**
 * Server: the edit route's layout. It reads the job first, so the route's loading skeleton draws
 * that status's action bar (a draft's or a published job's) and as many questions as it has. A job it can't read
 * leaves the status unknown; the page then answers (not found, or the error screen).
 */
export async function EditJobLayout({ id, children }: { id: Uuid; children: ReactNode }) {
  const res = await loadJob(id);
  const job = res.success ? res.data : undefined;
  const shape = job ? { status: job.status, questions: job.questions.length, questionsLocked: job.questionsLocked } : undefined;
  return <JobStatusProvider shape={shape}>{children}</JobStatusProvider>;
}

/** Server: a job's form. Outside the viewer's scope (or gone) the API answers 404 → not found (§2). */
export async function EditJobScreen({ locale, id, searchParams }: { locale: Locale; id: Uuid; searchParams: SearchParamsRecord }) {
  const res = await loadJob(id);
  if (res.success === false && (res.status === 404 || res.status === 400)) notFound();
  if (!res.success || !res.data) throw new Error(`job ${id} couldn't load (${res.success === false ? res.status : 'no data'})`);
  // A new job's refused publish, handed over once by the new-job form: a known error code only.
  const raw = searchParams.publishFailed;
  const publishFailed = typeof raw === 'string' && ERROR_CODES.has(raw) ? raw : undefined;
  return (
    <RecruitmentI18n locale={locale}>
      <JobForm basePath={`/${locale}/recruitment/jobs`} job={res.data} today={schoolDayOf(new Date())} publishFailed={publishFailed} />
    </RecruitmentI18n>
  );
}

/**
 * Server: a job's page around its tabs (plan T11) — the header, the job's actions and the tabs,
 * drawn once by the route's layout. The tabs read the job from the same request's cache.
 */
export async function JobLayout({ locale, id, children }: { locale: Locale; id: Uuid; children: ReactNode }) {
  const job = orNotFound(await loadJob(id), `job ${id}`);
  return (
    <RecruitmentI18n locale={locale}>
      <JobShell job={job} basePath={`/${locale}/recruitment/jobs`} today={schoolDayOf(new Date())}>
        {children}
      </JobShell>
    </RecruitmentI18n>
  );
}

/**
 * Server: the job's Applications tab for the URL's stage / search / page (the API pages, searches
 * and counts; one's own application left out, G-6). Without `…applications.view` there is no such
 * tab: the page opens on Details.
 */
export async function JobApplicationsScreen({ locale, id, searchParams }: { locale: Locale; id: Uuid; searchParams: SearchParamsRecord }) {
  if (!can(await getSession(), 'recruitment.applications.view')) redirect(`/${locale}/recruitment/jobs/${id}/details`);
  const query = parseApplicationsQuery(searchParams);
  const [job, res] = await Promise.all([loadJob(id), GET_JOB_APPLICATIONS(id, query)]);
  const page = res.success ? res.data : undefined;
  return (
    <RecruitmentI18n locale={locale}>
      <ApplicationsTab
        jobHref={`/${locale}/recruitment/jobs/${id}`}
        applicationsHref={`/${locale}/recruitment/applications`}
        jobId={id}
        query={query}
        rows={page?.items ?? []}
        total={page?.total ?? 0}
        counts={page?.counts}
        archived={job.success ? job.data?.status === JobStatus.ARCHIVED : false}
        error={!res.success}
      />
    </RecruitmentI18n>
  );
}

/** Server: the job's Details tab — everything the job says, read only. */
export async function JobDetailsScreen({ locale, id }: { locale: Locale; id: Uuid }) {
  const job = orNotFound(await loadJob(id), `job ${id}`);
  return (
    <RecruitmentI18n locale={locale}>
      <JobDetails job={job} />
    </RecruitmentI18n>
  );
}

/** The application for one request: the route's layout and its tab share a single GET. */
const loadApplication = cache((id: Uuid) => GET_APPLICATION(id));

/**
 * Server: an application's page around its tabs. Outside the viewer's scope, gone, or their own
 * application (404, or 409 `OWN_APPLICATION`) → not found.
 */
export async function ApplicationLayout({ locale, id, children }: { locale: Locale; id: Uuid; children: ReactNode }) {
  const app = orNotFound(await loadApplication(id), `application ${id}`);
  return (
    <RecruitmentI18n locale={locale}>
      <ApplicationShell app={app} recruitmentHref={`/${locale}/recruitment`}>
        {children}
      </ApplicationShell>
    </RecruitmentI18n>
  );
}

/** Server: the application tab — the applicant, answers, stage and its actions, notes, ratings. */
export async function ApplicationScreen({ locale, id }: { locale: Locale; id: Uuid }) {
  const app = orNotFound(await loadApplication(id), `application ${id}`);
  return (
    <RecruitmentI18n locale={locale}>
      <ApplicationView app={app} recruitmentHref={`/${locale}/recruitment`} />
    </RecruitmentI18n>
  );
}

/** An item the draft names, by name for its picker (hidden ones too: the draft leaves those out anyway). */
async function namedItem(load: (query: ListStagesQuery) => Promise<ApiResult<NamedRef[]>>, id: Uuid | null): Promise<NamedRef | null> {
  if (!id) return null;
  const res = await load({ ids: [id], includeHidden: true });
  const item = res.success ? res.data?.[0] : undefined;
  return item ? { id: item.id, nameEn: item.nameEn, nameAr: item.nameAr } : null;
}

/**
 * Server: Create employee record (plan T12) — HR's Add employee form, pre-filled from the hired
 * application's draft. An application that can't get a record now (moved back, already linked, its
 * job archived, deleted: the draft's 409) goes back to its page, which shows why; outside the
 * viewer's reach, or their own → not found.
 */
export async function ApplicationEmployeeScreen({ locale, id, contractExtra }: { locale: Locale; id: Uuid; contractExtra?: ReactNode }) {
  const [appRes, draftRes] = await Promise.all([loadApplication(id), GET_EMPLOYEE_DRAFT(id)]);
  const app = orNotFound(appRes, `application ${id}`);
  if (draftRes.success === false && draftRes.status === 409) {
    // Back to the application, whose toast says why (only the refusal's code travels).
    const reason = encodeURIComponent(draftRes.error ?? 'CONFLICT');
    redirect(`/${locale}/recruitment/applications/${id}?${EMPLOYEE_FORM_CLOSED_PARAM}=${reason}`);
  }
  const draft = orNotFound(draftRes, `employee draft ${id}`);
  const [stage, department, jobTitle, managers] = await Promise.all([
    namedItem(GET_STAGES, draft.stageId),
    namedItem(GET_DEPARTMENTS, draft.departmentId),
    namedItem(GET_JOB_TITLES, draft.jobTitleId),
    // HR's own read, as its Add employee page asks it: is there any manager (the manager field's note).
    GET_MANAGER_OPTIONS(undefined, { limit: 1 }),
  ]);
  return (
    <RecruitmentI18n locale={locale}>
      <EmployeeFromApplication
        app={app}
        draft={draft}
        selected={{ stage, department, jobTitle }}
        recruitmentHref={`/${locale}/recruitment`}
        employeesHref={`/${locale}/employees`}
        hasManagerCandidates={!managers.success || (managers.meta?.total ?? 0) > 0}
        contractExtra={contractExtra}
      />
    </RecruitmentI18n>
  );
}

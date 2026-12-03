import { ErrorCode, schoolDayOf, type Uuid } from '@school-erp/shared';
import { notFound } from 'next/navigation';
import { cache, type ReactNode } from 'react';
import { JobStatusProvider } from './components/job-status-context';
import { can, getSession } from '@/core/auth';
import type { Locale } from '@/shared/lib/i18n';
import { GET_DEPARTMENTS, GET_JOB, GET_JOBS, GET_STAGES } from './apis';
import { JobForm } from './components/job-form';
import { JobsList } from './components/jobs-list';
import { parseJobsQuery, type SearchParamsRecord } from './lib/list-query';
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
 * Server: the edit route's layout. It reads the job's status first, so the route's loading
 * skeleton draws that status's action bar (a draft's or a published job's). A job it can't read
 * leaves the status unknown; the page then answers (not found, or the error screen).
 */
export async function EditJobLayout({ id, children }: { id: Uuid; children: ReactNode }) {
  const res = await loadJob(id);
  return <JobStatusProvider status={res.success ? res.data?.status : undefined}>{children}</JobStatusProvider>;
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

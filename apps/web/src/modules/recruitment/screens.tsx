import { schoolDayOf, type Uuid } from '@school-erp/shared';
import { notFound } from 'next/navigation';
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

/** Server: a job's form. Outside the viewer's scope (or gone) the API answers 404 → not found (§2). */
export async function EditJobScreen({ locale, id }: { locale: Locale; id: Uuid }) {
  const res = await GET_JOB(id);
  if (res.success === false && (res.status === 404 || res.status === 400)) notFound();
  if (!res.success || !res.data) throw new Error(`job ${id} couldn't load (${res.success === false ? res.status : 'no data'})`);
  return (
    <RecruitmentI18n locale={locale}>
      <JobForm basePath={`/${locale}/recruitment/jobs`} job={res.data} today={schoolDayOf(new Date())} />
    </RecruitmentI18n>
  );
}

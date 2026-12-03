/*
 * Front door of the recruitment screens (§12, plan docs/plans/2026-12-03-recruitment-plan.md).
 * Routes under `app/[locale]/(dashboard)/recruitment` import from here only (the History tabs'
 * server screens from `./history-screen`, kept out of here because client components import this).
 * T10: Recruitment → Jobs and the job form; T11: a job's page with its applications, and an
 * application's page. Settings → Recruitment comes in T13–T14.
 */
export { RecruitmentI18n, recruitmentMessages } from './messages';
export {
  ApplicationEmployeeScreen,
  ApplicationLayout,
  ApplicationScreen,
  EditJobLayout,
  EditJobScreen,
  JobApplicationsScreen,
  JobDetailsScreen,
  JobLayout,
  JobsScreen,
  NewJobScreen,
} from './screens';
export { JobFormSkeleton, JobsSkeleton } from './components/jobs-skeleton';
export {
  ApplicationEmployeePageSkeleton,
  ApplicationHistoryPageSkeleton,
  ApplicationHistorySkeleton,
  ApplicationPageSkeleton,
  ApplicationSkeleton,
  JobApplicationsPageSkeleton,
  JobApplicationsSkeleton,
  JobDetailsPageSkeleton,
  JobDetailsSkeleton,
  JobHistoryPageSkeleton,
  JobHistorySkeleton,
} from './components/page-skeletons';
export type { SearchParamsRecord } from './lib/list-query';
export { jobsMetadata } from './lib/metadata';

/*
 * Front door of the recruitment screens (§12, plan docs/plans/2026-12-03-recruitment-plan.md).
 * Routes under `app/[locale]/(dashboard)/recruitment` import from here only. T10: Recruitment →
 * Jobs and the job form; a job's page with its applications, an application and Settings →
 * Recruitment come in T11–T14.
 */
export { RecruitmentI18n, recruitmentMessages } from './messages';
export { EditJobLayout, EditJobScreen, JobsScreen, NewJobScreen } from './screens';
export { JobFormSkeleton, JobsSkeleton } from './components/jobs-skeleton';
export type { SearchParamsRecord } from './lib/list-query';
export { jobsMetadata } from './lib/metadata';

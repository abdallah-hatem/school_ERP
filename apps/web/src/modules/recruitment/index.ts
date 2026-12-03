/*
 * Front door of the recruitment screens (§12, plan docs/plans/2026-12-03-recruitment-plan.md).
 * Routes under `app/[locale]/(dashboard)/recruitment` import from here only. T1 is the foundation:
 * the module's words; the screens (Jobs, a job and its applications, an application, Settings →
 * Recruitment) and their `apis.ts` come in T10–T14.
 */
export { RecruitmentI18n, recruitmentMessages } from './messages';

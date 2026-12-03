/*
 * The screens the skeleton spec compares, and which of them covers each route's `loading.tsx`.
 * Plain data (no Playwright import), so the unit guard `src/test/skeleton-coverage.guard.test.ts`
 * can read it: a `loading.tsx` whose route isn't listed in SKELETON_ROUTES fails that test, so a
 * new page can't skip the skeleton check (owner, 2026-11-21 — the Approved payroll pages from #171
 * had been left out and their header skeleton lost its buttons and pill unnoticed).
 */

/** Every screen with a skeleton, in menu order. */
export const SKELETON_SCREENS = [
  'dashboard',
  'employees',
  'employee-details',
  'employee-contracts',
  'employee-penalties',
  'employee-payroll',
  'employee-history',
  'employee-new',
  'employee-edit',
  'contracts',
  'recruitment-jobs',
  'recruitment-job-new',
  'recruitment-job-edit',
  'recruitment-job-edit-open',
  'recruitment-job',
  'recruitment-job-details',
  'recruitment-job-history',
  'recruitment-application',
  'recruitment-application-history',
  'penalties',
  'lateness',
  'payroll',
  'payroll-run',
  'payroll-run-history',
  'payslip',
  'payroll-cash-list',
  'payroll-taxes',
  'payroll-taxes-month',
  'accounting-payroll',
  'accounting-payroll-month',
  'activity',
  'users',
  'user-new',
  'user-edit',
  'roles',
  'role-new',
  'role-edit',
  'account',
  'account-notifications',
  'settings-school',
  'settings-structure',
  'settings-lists',
  'settings-hr-rules',
  'settings-catalogue',
  'settings-contract-templates',
  'settings-recruitment',
  'settings-notifications',
  'contract-template-new',
  'contract-template-edit',
] as const;
export type SkeletonScreenName = (typeof SKELETON_SCREENS)[number];

/**
 * Each `loading.tsx` under `src/app/[locale]/(dashboard)/`, by its folder, and the screens whose
 * check shows it. A parent boundary (`employees/[id]`, `payroll/[id]`) is what a hard load of the
 * routes below it shows first, so the screens under it cover it. An entry may instead be an
 * exemption — `{ exempt: '<why>' }` — for a `loading.tsx` no screen can show; none today.
 */
export const SKELETON_ROUTES: Record<string, readonly SkeletonScreenName[] | { exempt: string }> = {
  'account/(profile)': ['account'],
  'account/notifications': ['account-notifications'],
  'accounting/payroll-taxes/(list)': ['payroll-taxes'],
  'accounting/payroll-taxes/[month]': ['payroll-taxes-month'],
  'accounting/payroll/(list)': ['accounting-payroll'],
  'accounting/payroll/[month]': ['accounting-payroll-month'],
  activity: ['activity'],
  contracts: ['contracts'],
  'employees/(list)': ['employees'],
  'employees/[id]': ['employee-details', 'employee-edit'],
  'employees/[id]/(profile)': ['employee-details'],
  'employees/[id]/(profile)/contracts': ['employee-contracts'],
  'employees/[id]/(profile)/history': ['employee-history'],
  'employees/[id]/(profile)/payroll': ['employee-payroll'],
  'employees/[id]/(profile)/penalties': ['employee-penalties'],
  'employees/[id]/edit': ['employee-edit'],
  'employees/new': ['employee-new'],
  lateness: ['lateness'],
  'payroll/(list)': ['payroll'],
  'payroll/[id]': ['payroll-run', 'payslip', 'payroll-cash-list'],
  'payroll/[id]/cash-list': ['payroll-cash-list'],
  'payroll/[id]/(run)': ['payroll-run'],
  'payroll/[id]/(run)/history': ['payroll-run-history'],
  'payroll/[id]/payslip/[lineId]': ['payslip'],
  penalties: ['penalties'],
  'recruitment/jobs/(list)': ['recruitment-jobs'],
  'recruitment/applications/[id]': ['recruitment-application', 'recruitment-application-history'],
  'recruitment/applications/[id]/(application)': ['recruitment-application'],
  'recruitment/applications/[id]/(application)/history': ['recruitment-application-history'],
  // `(page)` keeps the job page's boundary off `edit/`, whose layout reads the status for its own skeleton.
  'recruitment/jobs/[id]/(page)': ['recruitment-job', 'recruitment-job-details', 'recruitment-job-history'],
  'recruitment/jobs/[id]/(page)/(job)': ['recruitment-job'],
  'recruitment/jobs/[id]/(page)/(job)/details': ['recruitment-job-details'],
  'recruitment/jobs/[id]/(page)/(job)/history': ['recruitment-job-history'],
  'recruitment/jobs/[id]/edit': ['recruitment-job-edit', 'recruitment-job-edit-open'],
  'recruitment/jobs/new': ['recruitment-job-new'],
  'settings/contract-templates/[id]': ['contract-template-edit'],
  'settings/contract-templates/new': ['contract-template-new'],
  'roles/(list)': ['roles'],
  'roles/[id]': ['role-edit'],
  'roles/new': ['role-new'],
  'users/(list)': ['users'],
  'users/[id]': ['user-edit'],
  'users/new': ['user-new'],
};

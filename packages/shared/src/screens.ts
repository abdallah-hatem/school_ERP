import type { PermissionKey } from './permissions';

/*
 * Which permissions open each screen of the web app (spec roles-permissions R6) — the one list the
 * page guards (`requireScreen`), the sidebar, the dashboard's quick links, the Settings sections and
 * the role-access smoke spec (apps/web/e2e/24-role-access.spec.ts) all read, so they can't drift
 * apart. View only: the API's guard is the protection.
 *
 * A requirement is one key, or several that are all required. A screen opens for a user holding at
 * least one of its `anyOf`; `anyOf: null` opens for every signed-in user.
 */

export type ScreenRequirement = PermissionKey | readonly PermissionKey[];

/**
 * The Settings screen's sections, in menu order (`?section=` in the URL), and the key that shows
 * each. Settings itself opens for anyone who may see one of them.
 */
export const SETTINGS_SECTION_ACCESS = {
  school: 'core.settings.view',
  structure: 'core.stages.view',
  lists: 'hr.lists.view',
  hrRules: 'hr.settings.view',
  catalogue: 'hr.penalty_catalogue.view',
  // Contract templates (spec 2026-11-24-contract-templates): one key, no view-only reader.
  contractTemplates: 'hr.contract_templates.manage',
  // Recruitment (§12, plan T13): every recruitment role reads it; `recruitment.settings.edit` changes it.
  recruitment: 'recruitment.jobs.view',
  // The payroll tax rule (§10): the Accountant's section.
  accounting: 'accounting.settings.view',
  // The school's notification defaults, reminder timing and retention (§11): the System admin
  // changes it, the HR manager sees it read-only (owner, 2026-11-18).
  notifications: 'core.notifications.view',
} as const satisfies Record<string, PermissionKey>;
export type SettingsSectionId = keyof typeof SETTINGS_SECTION_ACCESS;
export const SETTINGS_SECTIONS = Object.keys(SETTINGS_SECTION_ACCESS) as SettingsSectionId[];

/**
 * The cards inside a section a link can land on (`&part=`): Settings scrolls the card into view and
 * marks it for a moment (owner, 2026-11-24: "Edit in settings" opens the exact place the rules live).
 */
export const SETTINGS_SECTION_PARTS = {
  hrRules: ['lateness', 'payroll', 'penalties', 'employees', 'calendar'],
  // The address and signatory a printed contract reads (contract templates spec).
  school: ['contracts'],
  // The Penalty actions card above the groups (spec 2026-11-25): the level editor's "Manage actions".
  catalogue: ['actions'],
} as const satisfies Partial<Record<SettingsSectionId, readonly string[]>>;
export type SettingsPartOf<S extends SettingsSectionId> = S extends keyof typeof SETTINGS_SECTION_PARTS
  ? (typeof SETTINGS_SECTION_PARTS)[S][number]
  : never;
export type SettingsPartId = SettingsPartOf<SettingsSectionId>;

/**
 * The one way to link into Settings: `/{locale}/settings?section=<id>[&part=<card>]`. A section the
 * viewer can't see opens their first one instead (the Settings screen decides that).
 */
export function settingsHref<S extends SettingsSectionId>(locale: string, section: S, part?: SettingsPartOf<S>): string {
  const query = new URLSearchParams({ section });
  if (part) query.set('part', part);
  return `/${locale}/settings?${query.toString()}`;
}

/** `?part=` → a card of `section`, or null. */
export function parseSettingsPart(section: SettingsSectionId | null | undefined, raw: string | null | undefined): SettingsPartId | null {
  if (!section || !raw || !(section in SETTINGS_SECTION_PARTS)) return null;
  const parts = SETTINGS_SECTION_PARTS[section as keyof typeof SETTINGS_SECTION_PARTS] as readonly string[];
  return parts.includes(raw) ? (raw as SettingsPartId) : null;
}

export interface ScreenAccess {
  /**
   * Path after the locale segment; `''` is the dashboard, `:id` / `:lineId` a record's id, `:month`
   * a `YYYY-MM` month.
   */
  path: string;
  anyOf: readonly ScreenRequirement[] | null;
}

const screen = (path: string, ...anyOf: ScreenRequirement[]): ScreenAccess => ({
  path,
  anyOf: anyOf.length > 0 ? anyOf : null,
});

/** A profile tab needs the profile itself (its layout's guard) and what the tab shows. */
const profileTab = (path: string, key: PermissionKey) => screen(path, ['hr.employees.view', key]);

export const SCREENS = {
  dashboard: screen(''),
  account: screen('/account'),
  accountNotifications: screen('/account/notifications'),
  employees: screen('/employees', 'hr.employees.view'),
  employeeNew: screen('/employees/new', 'hr.employees.create'),
  employee: screen('/employees/:id', 'hr.employees.view'),
  employeeEdit: screen('/employees/:id/edit', 'hr.employees.edit'),
  employeePenalties: profileTab('/employees/:id/penalties', 'hr.penalties.view'),
  employeePayroll: profileTab('/employees/:id/payroll', 'hr.payroll.view'),
  employeeHistory: profileTab('/employees/:id/history', 'core.audit.view'),
  // Contracts (spec 2026-11-24): the employee's contract history, and the renewal season.
  employeeContracts: profileTab('/employees/:id/contracts', 'hr.contracts.view'),
  contracts: screen('/contracts', 'hr.contracts.view'),
  penalties: screen('/penalties', 'hr.penalties.view'),
  lateness: screen('/lateness', 'hr.lateness.view'),
  payroll: screen('/payroll', 'hr.payroll.view'),
  payrollRun: screen('/payroll/:id', 'hr.payroll.view'),
  // The run's History tab: the run (its layout's guard) and the activity log.
  payrollRunHistory: screen('/payroll/:id/history', ['hr.payroll.view', 'core.audit.view']),
  payslip: screen('/payroll/:id/payslip/:lineId', 'hr.payroll.view'),
  // §6 (2026-11-30): an approved run's cash list — the bank sheet's access (the API also needs every salary).
  payrollCashList: screen('/payroll/:id/cash-list', ['hr.payroll.view', 'hr.payroll.export_bank_sheet', 'hr.employees.view_salary']),
  // Accounting (§10): the year board of payroll taxes and one month's statement (`:month` YYYY-MM).
  // Accounting → Payroll: HR's approved months as HR shows them, plus insurance and taxes.
  accountingPayroll: screen('/accounting/payroll', 'accounting.payroll.view'),
  accountingPayrollMonth: screen('/accounting/payroll/:month', 'accounting.payroll.view'),
  payrollTaxes: screen('/accounting/payroll-taxes', 'accounting.payroll.view'),
  payrollTaxesMonth: screen('/accounting/payroll-taxes/:month', 'accounting.payroll.view'),
  settings: screen('/settings', ...Object.values(SETTINGS_SECTION_ACCESS)),
  // The template editor (Settings → HR → Contract templates → New template / Edit).
  contractTemplateNew: screen('/settings/contract-templates/new', 'hr.contract_templates.manage'),
  contractTemplate: screen('/settings/contract-templates/:id', 'hr.contract_templates.manage'),
  // Recruitment (§12, plan T10): the jobs list (HR → Recruitment in the menu, T14) and the job form.
  recruitmentJobs: screen('/recruitment/jobs', 'recruitment.jobs.view'),
  // Writing a job needs its view key too (the API's rule: every write needs the view covering the job).
  recruitmentJobNew: screen('/recruitment/jobs/new', ['recruitment.jobs.view', 'recruitment.jobs.manage']),
  recruitmentJobEdit: screen('/recruitment/jobs/:id/edit', ['recruitment.jobs.view', 'recruitment.jobs.manage']),
  // A job's page (plan T11): its layout guards the job; the Applications tab (the page itself)
  // needs the applications' key too and otherwise opens on Details; History needs the log.
  recruitmentJob: screen('/recruitment/jobs/:id', 'recruitment.jobs.view'),
  recruitmentJobDetails: screen('/recruitment/jobs/:id/details', 'recruitment.jobs.view'),
  recruitmentJobHistory: screen('/recruitment/jobs/:id/history', ['recruitment.jobs.view', 'core.audit.view']),
  // One application (plan T11) and its History tab.
  recruitmentApplication: screen('/recruitment/applications/:id', 'recruitment.applications.view'),
  recruitmentApplicationHistory: screen('/recruitment/applications/:id/history', ['recruitment.applications.view', 'core.audit.view']),
  // Create employee record from a hired application (plan T12): HR's Add employee form, pre-filled.
  // The API needs both modules' keys, and HR's create needs every salary (R7) — the salary key here.
  recruitmentApplicationEmployee: screen('/recruitment/applications/:id/employee', [
    'recruitment.applications.view',
    'recruitment.applications.manage',
    'hr.employees.create',
    'hr.employees.view_salary',
  ]),
  activity: screen('/activity', 'core.audit.view'),
  users: screen('/users', 'core.users.view'),
  userNew: screen('/users/new', 'core.users.manage'),
  user: screen('/users/:id', 'core.users.view'),
  roles: screen('/roles', 'core.roles.view'),
  roleNew: screen('/roles/new', 'core.roles.manage'),
  role: screen('/roles/:id', 'core.roles.view'),
} as const satisfies Record<string, ScreenAccess>;
export type ScreenId = keyof typeof SCREENS;
export const SCREEN_IDS = Object.keys(SCREENS) as ScreenId[];

/**
 * The screens the sidebar links to, in menu order (apps/web `NAV_MODULES` draws them with their
 * icons and groups; a unit test keeps the two the same).
 */
export const SIDEBAR_SCREENS = [
  'dashboard',
  'employees',
  'contracts',
  'penalties',
  'lateness',
  'payroll',
  'recruitmentJobs',
  'accountingPayroll',
  'payrollTaxes',
  'settings',
  'activity',
  'users',
  'roles',
] as const satisfies readonly ScreenId[];

/** Whether a set of granted keys meets one requirement (all of its keys). */
function meets(granted: ReadonlySet<string>, required: ScreenRequirement): boolean {
  return (typeof required === 'string' ? [required] : required).every((k) => granted.has(k));
}

/** Whether someone holding `granted` may open `id`. */
export function canOpenScreen(granted: readonly string[] | ReadonlySet<string>, id: ScreenId): boolean {
  const set = granted instanceof Set ? granted : new Set(granted as readonly string[]);
  const { anyOf } = SCREENS[id] as ScreenAccess;
  return anyOf === null || anyOf.some((r) => meets(set, r));
}

/** The Settings sections someone holding `granted` may view, in menu order. */
export function visibleSettingsSections(granted: readonly string[] | ReadonlySet<string>): SettingsSectionId[] {
  const set = granted instanceof Set ? granted : new Set(granted as readonly string[]);
  return SETTINGS_SECTIONS.filter((id) => set.has(SETTINGS_SECTION_ACCESS[id]));
}

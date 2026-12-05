/*
 * HR's front door for other modules (the module-boundary rule: another module imports `hr` only
 * through this file). HR's own routes keep importing its parts (`@/modules/hr/employees`, …).
 *
 * Recruitment (plan T12): "Create employee record" opens HR's own Add employee form in its "from
 * application" mode (`source`) and draws its skeleton; "Link an existing employee" searches HR's own
 * employee list; the form's manager note asks HR's manager read; creating or linking expires HR's
 * employees tag. The job form's "Also teaches in" (owner, 2026-12-05) is HR's own control
 * (`OtherStagesPicker`).
 */
export {
  EmployeeForm,
  EmployeePageSkeleton,
  EmployeesI18n,
  OtherStagesPicker,
  type OtherStageChoice,
  type EmployeeFormProps,
  type EmployeeFormSource,
  type EmployeeSaveRefusal,
} from './employees';
export { GET_EMPLOYEES, GET_MANAGER_OPTIONS } from './employees/apis';
export { EMPLOYEES_TAG } from './employees/lib/cache-tags';

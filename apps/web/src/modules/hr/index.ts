/*
 * HR's front door for other modules (the module-boundary rule: another module imports `hr` only
 * through this file). HR's own routes keep importing its parts (`@/modules/hr/employees`, …).
 *
 * Recruitment (plan T12): "Create employee record" opens HR's own Add employee form in its "from
 * application" mode (`source`), and draws its skeleton.
 */
export {
  EmployeeForm,
  EmployeePageSkeleton,
  EmployeesI18n,
  type EmployeeFormProps,
  type EmployeeFormSource,
  type EmployeeSaveRefusal,
} from './employees';

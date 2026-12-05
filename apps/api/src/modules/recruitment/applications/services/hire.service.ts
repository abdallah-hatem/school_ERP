import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditEntityType,
  ErrorCode,
  JobStatus,
  applicantNameFields,
  type Application,
  type ApplicationEmployee,
  type EmployeeDraft,
  type PermissionKey,
} from '@school-erp/shared';
import { CodedException } from '../../../../common/errors/coded.exception';
import { AuditService } from '../../../../core/audit';
import { AfterCommit } from '../../../../database/transactions';
import { EmployeesService, type CreateEmployeeDto } from '../../../hr';
import { RecruitmentAccessService } from '../../access/recruitment-access.service';
import { jobInScope } from '../../jobs/jobs.pure';
import { createEmployeeOutcome, isOwnApplication } from '../pipeline.pure';
import { ApplicationsRepository, type ApplicationRow, type JobForEmployeeDraft } from '../repositories/applications.repository';
import { ApplicationsService } from './applications.service';
import { PipelineService } from './pipeline.service';

const VIEW: PermissionKey = 'recruitment.applications.view';
const MANAGE: PermissionKey = 'recruitment.applications.manage';

/** A list item the pre-fill may use: set on the job and still visible (hidden since → HR picks). */
const visibleId = (item: { id: string; isActive: boolean } | null): string | null => (item?.isActive ? item.id : null);

/** The employee as an application shows it (and as a 409 names it). */
const employeeRef = (e: ApplicationEmployee): ApplicationEmployee => ({
  id: e.id,
  code: e.code,
  nameEn: e.nameEn,
  nameAr: e.nameAr,
  status: e.status,
});

/**
 * Hired → employee (spec → Hired → employee, F4; plan T6; G-24). Optional: marking an application
 * Hired creates nothing; a Hired application offers **Create employee record** until one is linked
 * (G-2: always, no waiting for a start day).
 *
 * - `draft` — the Add employee form's pre-fill (`EmployeeDraft`).
 * - `createEmployee` — HR's own `EmployeesService.create` (HR's front door; recruitment never writes
 *   HR's tables) **in the request's transaction**, under `PipelineService.lockForWrite` (the job's
 *   row shared, then the application's for update), then the link and the
 *   `recruitment.application.employee_link` entry next to HR's `hr.employee.create`. Every §3 rule is
 *   HR's: the DTO (hire date not in the future — G-2 — on the school's clock), the national ID's
 *   uniqueness, the lists' visibility, "only who sees every salary creates". A refusal anywhere rolls
 *   it all back: no employee, no link, no entries (E34). A national ID already used (409
 *   `DUPLICATE_NATIONAL_ID`) names that employee in `data.employee` when the caller may view them, so
 *   the screen can offer "Link this employee instead" (G-24).
 * - `linkExisting` — G-24: a hired applicant already in HR (a former employee, or one HR added by
 *   hand) is linked to that employee, read through HR's `EmployeesService.get` (404 unless
 *   `hr.employees.view` covers them). One application per employee: 409 `EMPLOYEE_LINKED_TO_APPLICATION`.
 *
 * All need `recruitment.applications.manage` covering the job (with `…view`); creating also
 * `hr.employees.create`, linking `hr.employees.view` (the controller). A second save waits on the
 * row lock and then finds the link: 409 `APPLICATION_ALREADY_LINKED` with the employee in `data`
 * (E33) — two at once make one employee. Nobody acts on their own application (G-6): the pre-fill is
 * 404 (a read), the writes 409 `OWN_APPLICATION`. An archived job → 409 `JOB_ARCHIVED` (G-1); a
 * deleted application → 409 `APPLICATION_DELETED`; not Hired → 409 `APPLICATION_NOT_HIRED`.
 */
@Injectable()
export class HireService {
  constructor(
    private readonly repository: ApplicationsRepository,
    private readonly applications: ApplicationsService,
    private readonly pipeline: PipelineService,
    private readonly access: RecruitmentAccessService,
    private readonly employees: EmployeesService,
    private readonly audit: AuditService,
    private readonly afterCommit: AfterCommit,
  ) {}

  /** `GET /recruitment/applications/:id/employee-draft`. */
  async draft(id: string): Promise<EmployeeDraft> {
    const scope = await this.access.scopeOfAll(VIEW, MANAGE);
    const row = await this.repository.findById(id);
    if (!row || !jobInScope(scope, row.job)) throw new NotFoundException();
    if (isOwnApplication(await this.access.ownContact(), row)) throw new NotFoundException();
    if (row.job.status === JobStatus.ARCHIVED) throw new CodedException(HttpStatus.CONFLICT, ErrorCode.JOB_ARCHIVED);
    if (row.deletedAt) throw new CodedException(HttpStatus.CONFLICT, ErrorCode.APPLICATION_DELETED);
    this.assertCanLink(row);
    const job = await this.repository.jobForEmployeeDraft(row.jobId);
    return employeeDraftOf(row, job);
  }

  /** `POST /recruitment/applications/:id/employee` — the employee created and linked, in one transaction. */
  async createEmployee(id: string, dto: CreateEmployeeDto): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.pipeline.lockForWrite(id, MANAGE);
      this.assertCanLink(row);
      const employee = await this.createThroughHr(dto);
      // A brand-new employee belongs to no other application.
      await this.repository.linkEmployee(id, employee.id);
      await this.recordLink(row, employee);
      return this.applications.get(id);
    });
  }

  /** `POST /recruitment/applications/:id/employee-link` (G-24) — an employee already in HR, linked. */
  async linkExisting(id: string, employeeId: string): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.pipeline.lockForWrite(id, MANAGE);
      this.assertCanLink(row);
      // HR's front door: 404 when unknown or outside the caller's `hr.employees.view` scope.
      const employee = await this.employees.get(employeeId);
      if ((await this.repository.isEmployeeLinked(employee.id)) || !(await this.repository.linkEmployee(id, employee.id))) {
        throw new CodedException(HttpStatus.CONFLICT, ErrorCode.EMPLOYEE_LINKED_TO_APPLICATION);
      }
      await this.recordLink(row, employee);
      return this.applications.get(id);
    });
  }

  /**
   * HR's create. A national ID already used is HR's own pre-check (nothing written, the transaction
   * still usable): the refusal then names the employee holding it — only one the caller may view.
   */
  private async createThroughHr(dto: CreateEmployeeDto): Promise<ApplicationEmployee> {
    try {
      return await this.employees.create(dto);
    } catch (e) {
      if (!(e instanceof CodedException) || e.code !== ErrorCode.DUPLICATE_NATIONAL_ID || !dto.nationalId) throw e;
      // not reported: the lookup only adds the holder to the refusal; failing, the refusal is thrown as it was.
      const holder = await this.employees.findViewableByNationalId(dto.nationalId).catch(() => null);
      if (!holder) throw e;
      throw new CodedException(e.getStatus(), e.code, e.code, e.params, { employee: employeeRef(holder) });
    }
  }

  // The reference labels the entry (spec → Audit); the employee's code and names are its change.
  private recordLink(row: Pick<ApplicationRow, 'id' | 'reference'>, employee: ApplicationEmployee): Promise<void> {
    return this.audit.record({
      action: 'recruitment.application.employee_link',
      entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id: row.id, label: row.reference },
      changes: [{ field: 'employeeId', before: null, after: `${employee.code} · ${employee.nameEn} · ${employee.nameAr}` }],
    });
  }

  private assertCanLink(row: ApplicationRow): void {
    const outcome = createEmployeeOutcome({ stage: row.stage, hasEmployee: row.employeeId !== null });
    if (outcome.kind !== 'refuse') return;
    if (outcome.code === ErrorCode.APPLICATION_ALREADY_LINKED && row.employee) {
      // "with the link": the screen shows the employee record that already exists.
      throw new CodedException(HttpStatus.CONFLICT, outcome.code, outcome.code, undefined, { employee: employeeRef(row.employee) });
    }
    throw new CodedException(HttpStatus.CONFLICT, outcome.code);
  }
}

/** The pre-fill from the application and its job (see `EmployeeDraft`). */
export function employeeDraftOf(
  row: Pick<ApplicationRow, 'id' | 'reference' | 'fullName' | 'phone' | 'email' | 'nationalId'>,
  job: JobForEmployeeDraft | null,
): EmployeeDraft {
  return {
    applicationId: row.id,
    reference: row.reference,
    ...applicantNameFields(row.fullName),
    phone: row.phone ?? '',
    email: row.email,
    nationalId: row.nationalId,
    stageId: visibleId(job?.stage ?? null),
    // "Also teaches in" (owner, 2026-12-05): the job's other stages still visible, HR may change them.
    otherStages: (job?.otherStages ?? []).flatMap(({ stage }) =>
      stage.isActive ? [{ id: stage.id, nameEn: stage.nameEn, nameAr: stage.nameAr }] : [],
    ),
    departmentId: visibleId(job?.department ?? null),
    jobTitleId: visibleId(job?.jobTitle ?? null),
    workSystem: job?.employmentType ?? null,
  };
}

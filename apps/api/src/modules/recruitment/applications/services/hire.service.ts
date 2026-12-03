import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditEntityType,
  ErrorCode,
  JobStatus,
  applicantNameFields,
  type Application,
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

/**
 * Hired → employee (spec → Hired → employee, F4; plan T6). Optional: marking an application Hired
 * creates nothing; a Hired application offers **Create employee record** until one is linked (G-2:
 * always, no waiting for a start day).
 *
 * - `draft` — the Add employee form's pre-fill (`EmployeeDraft`).
 * - `createEmployee` — HR's own `EmployeesService.create` (HR's front door; recruitment never writes
 *   HR's tables) **in the request's transaction**, under `PipelineService.lockForWrite` (the job's
 *   row shared, then the application's for update), then the link and the
 *   `recruitment.application.employee_link` entry next to HR's `hr.employee.create`. Every §3 rule is
 *   HR's: the DTO (hire date not in the future — G-2 — on the school's clock), the national ID's
 *   uniqueness, the lists' visibility, "only who sees every salary creates". A refusal anywhere rolls
 *   it all back: no employee, no link, no entries (E34).
 *
 * Both need `recruitment.applications.manage` covering the job (with `…view`) and
 * `hr.employees.create` (the controller). A second save waits on the row lock and then finds the
 * link: 409 `APPLICATION_ALREADY_LINKED` with the employee in `data` (E33) — two at once make one
 * employee. Nobody acts on their own application (G-6): the pre-fill is 404 (a read), the save 409
 * `OWN_APPLICATION` (a write). An archived job → 409 `JOB_ARCHIVED` (G-1); a deleted application →
 * 409 `APPLICATION_DELETED`; not Hired → 409 `APPLICATION_NOT_HIRED`.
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
    if (!row || !jobInScope(scope, row.job.stage)) throw new NotFoundException();
    if (isOwnApplication(await this.access.ownContact(), row)) throw new NotFoundException();
    if (row.job.status === JobStatus.ARCHIVED) throw new CodedException(HttpStatus.CONFLICT, ErrorCode.JOB_ARCHIVED);
    if (row.deletedAt) throw new CodedException(HttpStatus.CONFLICT, ErrorCode.APPLICATION_DELETED);
    this.assertCanCreate(row);
    const job = await this.repository.jobForEmployeeDraft(row.jobId);
    return employeeDraftOf(row, job);
  }

  /** `POST /recruitment/applications/:id/employee` — the employee created and linked, in one transaction. */
  async createEmployee(id: string, dto: CreateEmployeeDto): Promise<Application> {
    return this.afterCommit.inTransaction(async () => {
      const { row } = await this.pipeline.lockForWrite(id, MANAGE);
      this.assertCanCreate(row);
      const employee = await this.employees.create(dto);
      await this.repository.linkEmployee(id, employee.id);
      // The reference labels the entry (spec → Audit); the employee's code and names are its change.
      await this.audit.record({
        action: 'recruitment.application.employee_link',
        entity: { type: AuditEntityType.RECRUITMENT_APPLICATION, id: row.id, label: row.reference },
        changes: [{ field: 'employee', before: null, after: `${employee.code} · ${employee.nameEn} · ${employee.nameAr}` }],
      });
      return this.applications.get(id);
    });
  }

  private assertCanCreate(row: ApplicationRow): void {
    const outcome = createEmployeeOutcome({ stage: row.stage, hasEmployee: row.employeeId !== null });
    if (outcome.kind !== 'refuse') return;
    if (outcome.code === ErrorCode.APPLICATION_ALREADY_LINKED && row.employee) {
      // "with the link": the screen shows the employee record that already exists.
      const { id, code, nameEn, nameAr } = row.employee;
      throw new CodedException(HttpStatus.CONFLICT, outcome.code, outcome.code, undefined, { employee: { id, code, nameEn, nameAr } });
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
    departmentId: visibleId(job?.department ?? null),
    jobTitleId: visibleId(job?.jobTitle ?? null),
    workSystem: job?.employmentType ?? null,
  };
}

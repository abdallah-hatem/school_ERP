import { NotFoundException } from '@nestjs/common';
import { ApplicationStage, ErrorCode, JobStatus, type Application } from '@school-erp/shared';
import { CodedException } from '../../../../common/errors/coded.exception';
import type { AuditRecordInput, AuditService } from '../../../../core/audit';
import type { AfterCommit } from '../../../../database/transactions';
import type { CreateEmployeeDto, EmployeesService } from '../../../hr';
import type { RecruitmentAccessService } from '../../access/recruitment-access.service';
import type { JobScope } from '../../jobs/jobs.pure';
import type { ApplicationRow, ApplicationsRepository, JobForEmployeeDraft } from '../repositories/applications.repository';
import type { ApplicationsService } from './applications.service';
import { employeeDraftOf, HireService } from './hire.service';
import type { PipelineService } from './pipeline.service';

/*
 * Hired → employee (plan T6) with its collaborators faked: the order (lock, check, HR's create, link,
 * entry), each refusal and that nothing follows it, and the pre-fill. The database side (the row lock
 * under two saves at once, the transaction rolling HR's employee back, the entries) is checked by the
 * API e2e spec `recruitment-hire.e2e-spec.ts`.
 */

const PRIMARY = '22222222-2222-4222-8222-222222222222';
const DEPT = '11111111-1111-4111-8111-111111111111';
const TITLE = '44444444-4444-4444-8444-444444444444';

function row(over: Partial<ApplicationRow> = {}): ApplicationRow {
  return {
    id: 'app-1',
    reference: 'APP-0040',
    jobId: 'job-1',
    fullName: 'منى أحمد',
    email: 'mona.a@mail.com',
    phone: '01005556667',
    emailNorm: 'mona.a@mail.com',
    phoneNorm: '+201005556667',
    nationalId: '29001011234567',
    stage: ApplicationStage.HIRED,
    employeeId: null,
    employee: null,
    deletedAt: null,
    job: { id: 'job-1', publicId: 'ab12cd34', titleEn: 'Maths', titleAr: 'رياضيات', status: JobStatus.CLOSED, stage: { id: PRIMARY, isNoStage: false }, otherStages: [] },
    ...over,
  } as ApplicationRow;
}

const JOB: JobForEmployeeDraft = {
  employmentType: 'PART_TIME_4',
  stage: { id: PRIMARY, isActive: true },
  otherStages: [],
  department: { id: DEPT, isActive: true },
  jobTitle: { id: TITLE, isActive: true },
};

const DTO = { nameEn: 'Mona Ahmed', nameAr: 'منى أحمد', hireDate: '2027-03-01' } as CreateEmployeeDto;
const EMPLOYEE = { id: 'emp-1', code: 'EMP-0123', nameEn: 'Mona Ahmed', nameAr: 'منى أحمد', status: 'ACTIVE' as const };

const FORMER = { id: 'emp-9', code: 'EMP-0009', nameEn: 'Sara Ali', nameAr: 'سارة علي', status: 'INACTIVE' as const };

function setup(
  opts: {
    row?: ApplicationRow | null;
    scope?: JobScope;
    own?: boolean;
    lockError?: Error;
    createError?: Error;
    /** The employee holding a national ID, as the caller may view them (G-24). */
    holder?: typeof FORMER | null;
    /** HR's get for the link: the employee, or its refusal (404 outside scope). */
    getError?: Error;
    /** Another application already holds the employee (pre-check), or wins the race (unique index). */
    employeeLinked?: boolean;
    linkConflict?: boolean;
  } = {},
) {
  const current = opts.row === undefined ? row() : opts.row;
  const calls: string[] = [];
  const recorded: AuditRecordInput[] = [];
  /* eslint-disable @typescript-eslint/require-await -- the fakes answer as the async collaborators do */
  const repository = {
    findById: jest.fn(async () => current),
    jobForEmployeeDraft: jest.fn(async () => JOB),
    linkEmployee: jest.fn(async () => {
      calls.push('link');
      return !opts.linkConflict;
    }),
    isEmployeeLinked: jest.fn(async () => opts.employeeLinked ?? false),
  } as unknown as ApplicationsRepository;
  const pipeline = {
    lockForWrite: jest.fn(async () => {
      calls.push('lock');
      if (opts.lockError) throw opts.lockError;
      return { row: current!, jobStatus: current!.job.status };
    }),
  } as unknown as PipelineService;
  const applications = {
    get: jest.fn(async () => ({ id: 'app-1' }) as Application),
  } as unknown as ApplicationsService;
  const access = {
    scopeOfAll: jest.fn(async () => opts.scope ?? { kind: 'all' }),
    ownContact: async () => (opts.own ? { emailNorm: 'mona.a@mail.com', phoneNorm: null } : null),
  } as unknown as RecruitmentAccessService;
  const employees = {
    create: jest.fn(async () => {
      calls.push('hr.create');
      if (opts.createError) throw opts.createError;
      return EMPLOYEE;
    }),
    get: jest.fn(async () => {
      calls.push('hr.get');
      if (opts.getError) throw opts.getError;
      return FORMER;
    }),
    findViewableByNationalId: jest.fn(async () => opts.holder ?? null),
  } as unknown as EmployeesService;
  const audit = {
    record: jest.fn(async (input: AuditRecordInput) => {
      calls.push('audit');
      recorded.push(input);
    }),
  } as unknown as AuditService;
  const afterCommit = { inTransaction: <T>(fn: () => Promise<T>) => fn() } as unknown as AfterCommit;
  /* eslint-enable @typescript-eslint/require-await */
  const service = new HireService(repository, applications, pipeline, access, employees, audit, afterCommit);
  return { service, calls, recorded, repository, employees, pipeline };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof CodedException ? e.code : e instanceof NotFoundException ? 404 : e;
  }
  return 'resolved';
};

describe('HireService.createEmployee', () => {
  it('S26 — locks, creates through HR’s service, links, then one employee_link entry with the reference and the employee', async () => {
    const { service, calls, recorded, employees, pipeline } = setup();
    await service.createEmployee('app-1', DTO);
    expect(calls).toEqual(['lock', 'hr.create', 'link', 'audit']);
    expect(pipeline.lockForWrite).toHaveBeenCalledWith('app-1', 'recruitment.applications.manage');
    expect(employees.create).toHaveBeenCalledWith(DTO);
    expect(recorded).toEqual([
      {
        action: 'recruitment.application.employee_link',
        entity: { type: 'recruitment_application', id: 'app-1', label: 'APP-0040' },
        changes: [{ field: 'employeeId', before: null, after: 'EMP-0123 · Mona Ahmed · منى أحمد' }],
      },
    ]);
  });

  it('E33 — already linked: 409 APPLICATION_ALREADY_LINKED with the employee in data; HR is never called', async () => {
    const { service, calls } = setup({ row: row({ employeeId: 'emp-1', employee: EMPLOYEE }) });
    const err = await service.createEmployee('app-1', DTO).catch((e: CodedException) => e);
    expect(err).toBeInstanceOf(CodedException);
    expect((err as CodedException).code).toBe(ErrorCode.APPLICATION_ALREADY_LINKED);
    expect((err as CodedException).data).toEqual({ employee: EMPLOYEE });
    expect(calls).toEqual(['lock']);
  });

  it('not Hired: 409 APPLICATION_NOT_HIRED; HR is never called', async () => {
    const { service, calls } = setup({ row: row({ stage: ApplicationStage.OFFER }) });
    expect(await code(service.createEmployee('app-1', DTO))).toBe(ErrorCode.APPLICATION_NOT_HIRED);
    expect(calls).toEqual(['lock']);
  });

  it('the lock’s refusals (own application, archived job, deleted, out of reach) stop it before HR', async () => {
    for (const error of [
      new CodedException(409, ErrorCode.OWN_APPLICATION),
      new CodedException(409, ErrorCode.JOB_ARCHIVED),
      new CodedException(409, ErrorCode.APPLICATION_DELETED),
      new NotFoundException(),
    ]) {
      const { service, calls } = setup({ lockError: error });
      await expect(service.createEmployee('app-1', DTO)).rejects.toBe(error);
      expect(calls).toEqual(['lock']);
    }
  });

  it('E34 — HR refuses (a national ID already used): the refusal passes through; no link, no entry', async () => {
    const refusal = new CodedException(409, ErrorCode.DUPLICATE_NATIONAL_ID);
    const { service, calls, recorded } = setup({ createError: refusal });
    await expect(service.createEmployee('app-1', DTO)).rejects.toBe(refusal);
    expect(calls).toEqual(['lock', 'hr.create']);
    expect(recorded).toEqual([]);
  });

  it('G-24 — a national ID already used names its holder in data, when the caller may view them', async () => {
    const refusal = new CodedException(409, ErrorCode.DUPLICATE_NATIONAL_ID);
    const withNid = { ...DTO, nationalId: '29001011234567' } as CreateEmployeeDto;
    const { service, employees, recorded } = setup({ createError: refusal, holder: FORMER });
    const err = (await service.createEmployee('app-1', withNid).catch((e: unknown) => e)) as CodedException;
    expect([err.getStatus(), err.code, err.data]).toEqual([409, ErrorCode.DUPLICATE_NATIONAL_ID, { employee: FORMER }]);
    expect(employees.findViewableByNationalId).toHaveBeenCalledWith('29001011234567');
    expect(recorded).toEqual([]);
  });

  it('G-24 — a holder the caller can’t view: HR’s refusal unchanged, nothing about them', async () => {
    const refusal = new CodedException(409, ErrorCode.DUPLICATE_NATIONAL_ID);
    const withNid = { ...DTO, nationalId: '29001011234567' } as CreateEmployeeDto;
    const { service } = setup({ createError: refusal, holder: null });
    await expect(service.createEmployee('app-1', withNid)).rejects.toBe(refusal);
  });

  it('other HR refusals are never enriched', async () => {
    const refusal = new CodedException(409, ErrorCode.DUPLICATE_FINGERPRINT_ID);
    const withNid = { ...DTO, nationalId: '29001011234567' } as CreateEmployeeDto;
    const { service, employees } = setup({ createError: refusal, holder: FORMER });
    await expect(service.createEmployee('app-1', withNid)).rejects.toBe(refusal);
    expect(employees.findViewableByNationalId).not.toHaveBeenCalled();
  });
});

describe('HireService.linkExisting (G-24)', () => {
  it('locks, reads the employee through HR’s service, links, then one employee_link entry', async () => {
    const { service, calls, recorded, employees } = setup();
    await service.linkExisting('app-1', 'emp-9');
    expect(calls).toEqual(['lock', 'hr.get', 'link', 'audit']);
    expect(employees.get).toHaveBeenCalledWith('emp-9');
    expect(employees.create).not.toHaveBeenCalled();
    expect(recorded).toEqual([
      {
        action: 'recruitment.application.employee_link',
        entity: { type: 'recruitment_application', id: 'app-1', label: 'APP-0040' },
        changes: [{ field: 'employeeId', before: null, after: 'EMP-0009 · Sara Ali · سارة علي' }],
      },
    ]);
  });

  it('this application already linked → 409 APPLICATION_ALREADY_LINKED; not Hired → 409 APPLICATION_NOT_HIRED; HR not read', async () => {
    const linked = setup({ row: row({ employeeId: 'emp-1', employee: EMPLOYEE }) });
    expect(await code(linked.service.linkExisting('app-1', 'emp-9'))).toBe(ErrorCode.APPLICATION_ALREADY_LINKED);
    expect(linked.calls).toEqual(['lock']);
    const offer = setup({ row: row({ stage: ApplicationStage.OFFER }) });
    expect(await code(offer.service.linkExisting('app-1', 'emp-9'))).toBe(ErrorCode.APPLICATION_NOT_HIRED);
    expect(offer.calls).toEqual(['lock']);
  });

  it('the employee linked to another application (found first, or by the unique index in a race) → 409 EMPLOYEE_LINKED_TO_APPLICATION, no entry', async () => {
    for (const opts of [{ employeeLinked: true }, { linkConflict: true }]) {
      const { service, recorded } = setup(opts);
      expect(await code(service.linkExisting('app-1', 'emp-9'))).toBe(ErrorCode.EMPLOYEE_LINKED_TO_APPLICATION);
      expect(recorded).toEqual([]);
    }
  });

  it('an employee HR doesn’t show the caller (unknown, outside hr.employees.view) → 404, nothing linked', async () => {
    const { service, calls } = setup({ getError: new NotFoundException() });
    expect(await code(service.linkExisting('app-1', 'emp-9'))).toBe(404);
    expect(calls).toEqual(['lock', 'hr.get']);
  });

  it('G-6 — one’s own application: the lock’s 409 OWN_APPLICATION, HR never read', async () => {
    const own = new CodedException(409, ErrorCode.OWN_APPLICATION);
    const { service, calls } = setup({ lockError: own });
    await expect(service.linkExisting('app-1', 'emp-9')).rejects.toBe(own);
    expect(calls).toEqual(['lock']);
  });
});

describe('HireService.draft', () => {
  it('S26 — the pre-fill for a Hired application', async () => {
    const { service } = setup();
    expect(await service.draft('app-1')).toEqual({
      applicationId: 'app-1',
      reference: 'APP-0040',
      nameEn: '',
      nameAr: 'منى أحمد',
      phone: '01005556667',
      email: 'mona.a@mail.com',
      nationalId: '29001011234567',
      stageId: PRIMARY,
      departmentId: DEPT,
      jobTitleId: TITLE,
      workSystem: 'PART_TIME_4',
      otherStages: [],
    });
  });

  it('G-6 — one’s own application, unknown, or outside the scope → 404 (a read)', async () => {
    expect(await code(setup({ own: true }).service.draft('app-1'))).toBe(404);
    expect(await code(setup({ row: null }).service.draft('app-1'))).toBe(404);
    expect(await code(setup({ scope: { kind: 'stages', stageIds: ['kg'] } }).service.draft('app-1'))).toBe(404);
  });

  it('G-1 / deleted / not hired / linked → 409 with the code', async () => {
    const archived = row({ job: { ...row().job, status: JobStatus.ARCHIVED } });
    expect(await code(setup({ row: archived }).service.draft('app-1'))).toBe(ErrorCode.JOB_ARCHIVED);
    expect(await code(setup({ row: row({ deletedAt: new Date() }) }).service.draft('app-1'))).toBe(ErrorCode.APPLICATION_DELETED);
    expect(await code(setup({ row: row({ stage: ApplicationStage.INTERVIEW }) }).service.draft('app-1'))).toBe(ErrorCode.APPLICATION_NOT_HIRED);
    expect(await code(setup({ row: row({ employeeId: 'emp-1', employee: EMPLOYEE }) }).service.draft('app-1'))).toBe(
      ErrorCode.APPLICATION_ALREADY_LINKED,
    );
  });
});

describe('employeeDraftOf', () => {
  it('G-3 — no job title on the job → null (HR picks it); hidden items → null; a Latin name → English', () => {
    const d = employeeDraftOf(row({ fullName: 'Nour Hassan' }), {
      employmentType: 'FULL_TIME',
      stage: { id: PRIMARY, isActive: false },
      otherStages: [],
      department: { id: DEPT, isActive: true },
      jobTitle: null,
    });
    expect([d.nameEn, d.nameAr, d.stageId, d.departmentId, d.jobTitleId, d.workSystem]).toEqual([
      'Nour Hassan',
      '',
      null,
      DEPT,
      null,
      'FULL_TIME',
    ]);
  });

  it('a draft job with no department or employment type → nulls', () => {
    const d = employeeDraftOf(row(), { employmentType: null, stage: null, otherStages: [], department: null, jobTitle: null });
    expect([d.stageId, d.departmentId, d.jobTitleId, d.workSystem]).toEqual([null, null, null, null]);
    expect(d.otherStages).toEqual([]);
  });

  it('E13 — the job\'s other stages pre-fill "Also teaches in" (owner, 2026-12-05): visible ones only, by name, even when the main stage is hidden', () => {
    const kg = { id: 'kg', nameEn: 'KG', nameAr: 'رياض الأطفال', isActive: true };
    const prep = { id: 'prep', nameEn: 'Preparatory', nameAr: 'الإعدادية', isActive: true };
    const old = { id: 'old', nameEn: 'Old', nameAr: 'قديمة', isActive: false };
    const d = employeeDraftOf(row(), {
      employmentType: 'FULL_TIME',
      stage: { id: PRIMARY, isActive: false },
      otherStages: [{ stage: kg }, { stage: old }, { stage: prep }],
      department: { id: DEPT, isActive: true },
      jobTitle: null,
    });
    expect(d.stageId).toBeNull();
    expect(d.otherStages).toEqual([
      { id: 'kg', nameEn: 'KG', nameAr: 'رياض الأطفال' },
      { id: 'prep', nameEn: 'Preparatory', nameAr: 'الإعدادية' },
    ]);
  });
});

import { ErrorCode, JobStatus, jobInputSchema, type PermissionKey } from '@school-erp/shared';
import { BadRequestException } from '@nestjs/common';
import { CodedException } from '../../../../common/errors/coded.exception';
import type { AuditRecordInput, AuditService } from '../../../../core/audit';
import type { NotificationsService, NotifyInput, ResolveInput } from '../../../../core/notifications';
import type { AfterCommit } from '../../../../database/transactions';
import type { RecruitmentAccessService } from '../../access/recruitment-access.service';
import type { JobScope } from '../jobs.pure';
import {
  emptyCounts,
  type JobData,
  type JobRow,
  type JobsRepository,
} from '../repositories/jobs.repository';
import { JobsService } from './jobs.service';

/*
 * The jobs service (plan T2) with its collaborators faked: each edge case the service decides — the
 * order of the checks, the no-ops, the stale 409's who and when, the questions lock, archiving,
 * copying and the scope. The database side (row locks, counts, search, the audit rows) is checked by
 * the API e2e spec `recruitment-jobs.e2e-spec.ts`.
 */

const DEPT = '11111111-1111-4111-8111-111111111111';
const PRIMARY = '22222222-2222-4222-8222-222222222222';
const KG = '33333333-3333-4333-8333-333333333333';

/** A stage as a job row holds it. */
function stageRef(id: string, isActive = true, isNoStage = false) {
  return { id, nameEn: `Stage ${id.slice(0, 4)}`, nameAr: `مرحلة ${id.slice(0, 4)}`, isActive, isNoStage };
}

function row(over: Partial<JobRow> = {}): JobRow {
  return {
    id: 'job-1',
    publicId: 'ab12cd34',
    titleEn: 'Maths teacher',
    titleAr: 'مدرس رياضيات',
    departmentId: DEPT,
    stageId: PRIMARY,
    jobTitleId: null,
    employmentType: 'FULL_TIME',
    openings: 1,
    deadline: new Date('2027-01-14T00:00:00.000Z'),
    descriptionEn: 'Teach maths.',
    descriptionAr: null,
    requirementsEn: null,
    requirementsAr: null,
    status: JobStatus.DRAFT,
    publishedAt: null,
    closedAt: null,
    closedHow: null,
    archivedAt: null,
    statusChangedAt: null,
    createdAt: new Date('2027-01-04T08:00:00.000Z'),
    updatedAt: new Date('2027-01-04T08:00:00.000Z'),
    department: { id: DEPT, nameEn: 'Teaching', nameAr: 'التدريس', isActive: true },
    stage: { id: PRIMARY, nameEn: 'Primary', nameAr: 'ابتدائي', isActive: true, isNoStage: false },
    otherStages: [],
    jobTitle: null,
    questions: [
      {
        id: 'q1',
        labelEn: 'Years?',
        labelAr: 'سنوات؟',
        type: 'SHORT_TEXT',
        required: true,
        sortOrder: 0,
      },
    ],
    createdBy: { name: 'Mona' },
    updatedBy: { name: 'Mona' },
    statusChangedBy: null,
    ...over,
  };
}

function setup(
  opts: {
    job?: JobRow | null;
    scope?: JobScope;
    hasApplications?: boolean;
    archive?: { inProgress: number; hiredWithoutEmployee: number };
    now?: string;
  } = {},
) {
  let current = opts.job === undefined ? row() : opts.job;
  const recorded: AuditRecordInput[] = [];
  const updates: JobData[] = [];
  /* eslint-disable @typescript-eslint/require-await -- the fakes answer as the async collaborators do */
  const repository = {
    findById: jest.fn(async () => current),
    lock: jest.fn(async () => current !== null),
    listItems: jest.fn(async (ids: Record<string, string | null | undefined>) => {
      const out: Record<string, { exists: boolean; isActive: boolean }> = {};
      if (ids.departmentId) out.department = { exists: true, isActive: true };
      if (ids.stageId) out.stage = { exists: true, isActive: ids.stageId !== 'hidden-stage' };
      if (ids.jobTitleId) out.jobTitle = { exists: ids.jobTitleId !== 'missing', isActive: true };
      return out;
    }),
    hasApplications: jest.fn(async () => opts.hasApplications ?? false),
    archiveCounts: jest.fn(async () => opts.archive ?? { inProgress: 0, hiredWithoutEmployee: 0 }),
    applicationCounts: jest.fn(
      async (ids: string[]) => new Map(ids.map((id) => [id, emptyCounts()])),
    ),
    publicIdTaken: jest.fn(async () => false),
    create: jest.fn(async (publicId: string, data: JobData) =>
      row({ ...(data as Partial<JobRow>), id: 'job-new', publicId, status: JobStatus.DRAFT }),
    ),
    update: jest.fn(async (_id: string, data: JobData) => {
      updates.push(data);
      current = row({ ...current!, ...(data as Partial<JobRow>) });
      return current;
    }),
    replaceQuestions: jest.fn(async () => undefined),
    // Every stage is known and visible but `hidden-stage`; `no-stage` is the "no stage" entry.
    stageStates: jest.fn(
      async (ids: string[]) =>
        new Map(ids.filter((id) => id !== 'missing-stage').map((id) => [id, { isActive: id !== 'hidden-stage', isNoStage: id === 'no-stage' }])),
    ),
    replaceOtherStages: jest.fn(async (_id: string, ids: string[]) => {
      current = row({ ...current!, otherStages: ids.map((id) => ({ stage: stageRef(id) })) });
    }),
    delete: jest.fn(async () => undefined),
  } as unknown as JobsRepository;
  const scopes: Record<string, JobScope> = {};
  const access = {
    scope: jest.fn(async (key: PermissionKey) => scopes[key] ?? opts.scope ?? { kind: 'all' }),
    scopeOfAll: jest.fn(async () => opts.scope ?? { kind: 'all' }),
    actorId: () => 'user-1',
    ownContact: async () => null,
  } as unknown as RecruitmentAccessService;
  const audit = {
    record: jest.fn(async (input: AuditRecordInput) => void recorded.push(input)),
  } as unknown as AuditService;
  const afterCommit = {
    inTransaction: <T>(fn: () => Promise<T>) => fn(),
  } as unknown as AfterCommit;
  const resolved: ResolveInput[] = [];
  const notified: NotifyInput[] = [];
  const notifications = {
    notify: jest.fn(async (input: NotifyInput) => {
      notified.push(input);
      return { created: 1 };
    }),
    resolve: jest.fn(async (input: ResolveInput) => {
      resolved.push(input);
      return { resolved: 1 };
    }),
  } as unknown as NotificationsService;
  /* eslint-enable @typescript-eslint/require-await */
  const service = new JobsService(repository, access, audit, afterCommit, notifications);
  jest.spyOn(service, 'now').mockReturnValue(new Date(opts.now ?? '2027-01-05T08:00:00.000Z'));
  return { service, repository, recorded, updates, resolved, notified };
}

async function refusal(p: Promise<unknown>): Promise<CodedException> {
  try {
    await p;
  } catch (e) {
    if (e instanceof CodedException) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}

const written = (recorded: AuditRecordInput[]) =>
  recorded.filter((r) => JSON.stringify(r.before) !== JSON.stringify(r.after));

describe('JobsService — publish (F1)', () => {
  it('E1 — publish with a past deadline: 400 JOB_DEADLINE_PASSED, stays Draft', async () => {
    const { service, updates } = setup({ now: '2027-01-15T08:00:00.000Z' });
    const e = await refusal(service.publish('job-1'));
    expect(e.code).toBe(ErrorCode.JOB_DEADLINE_PASSED);
    expect(e.getStatus()).toBe(400);
    expect(updates).toEqual([]);
  });

  it('E2 — no description in either language: 400 VALIDATION_FAILED naming descriptionEn / descriptionAr', async () => {
    const { service } = setup({ job: row({ descriptionEn: null }) });
    await expect(service.publish('job-1')).rejects.toBeInstanceOf(BadRequestException);
    try {
      await service.publish('job-1');
    } catch (e) {
      const lines = ((e as BadRequestException).getResponse() as { message: string[] }).message;
      expect(lines.map((l) => l.split(':')[0])).toEqual(['descriptionEn', 'descriptionAr']);
    }
  });

  it('S1 — job_publish_validates_fields_and_deadline: fields first, then the deadline, then Open; a fourth press is a no-op', async () => {
    const { service, recorded } = setup({
      job: row({
        titleAr: '',
        descriptionEn: null,
        deadline: new Date('2027-01-10T00:00:00.000Z'),
      }),
      now: '2027-01-11T08:00:00.000Z',
    });
    await expect(service.publish('job-1')).rejects.toBeInstanceOf(BadRequestException);
    const fixed = setup({
      job: row({ deadline: new Date('2027-01-10T00:00:00.000Z') }),
      now: '2027-01-11T08:00:00.000Z',
    });
    expect((await refusal(fixed.service.publish('job-1'))).code).toBe(
      ErrorCode.JOB_DEADLINE_PASSED,
    );
    const ok = setup({
      job: row({ deadline: new Date('2027-01-11T00:00:00.000Z') }),
      now: '2027-01-11T08:00:00.000Z',
    });
    const published = await ok.service.publish('job-1');
    expect(published.status).toBe(JobStatus.OPEN);
    expect(published.publishedAt).toBe('2027-01-11T08:00:00.000Z');
    expect(written(ok.recorded).map((r) => r.action)).toEqual(['recruitment.job.publish']);
    await ok.service.publish('job-1');
    expect(written(ok.recorded)).toHaveLength(1);
    expect(recorded).toEqual([]);
  });

  it('E3 — publish twice: the second is 200 with no change and no entry', async () => {
    const { service, updates, recorded } = setup({ job: row({ status: JobStatus.OPEN }) });
    const job = await service.publish('job-1');
    expect(job.status).toBe(JobStatus.OPEN);
    expect(updates).toEqual([]);
    expect(written(recorded)).toEqual([]);
    expect(recorded.map((r) => r.action)).toEqual(['recruitment.job.publish']);
  });

  it('publishing an archived job: 409 JOB_ARCHIVED', async () => {
    const { service } = setup({ job: row({ status: JobStatus.ARCHIVED }) });
    expect((await refusal(service.publish('job-1'))).code).toBe(ErrorCode.JOB_ARCHIVED);
  });
});

describe('JobsService — stale actions', () => {
  it('publishing a job someone else closed meanwhile: 409 JOB_STATUS_CHANGED with who and when', async () => {
    const { service } = setup({
      job: row({
        status: JobStatus.CLOSED,
        closedAt: new Date('2027-01-06T09:00:00.000Z'),
        closedHow: 'BY_HAND',
        statusChangedAt: new Date('2027-01-06T09:00:00.000Z'),
        statusChangedBy: { name: 'Karim' },
      }),
    });
    const e = await refusal(service.publish('job-1'));
    expect(e.code).toBe(ErrorCode.JOB_STATUS_CHANGED);
    expect(e.getStatus()).toBe(409);
    expect(e.params).toEqual({
      status: JobStatus.CLOSED,
      by: 'Karim',
      byKind: 'person',
      at: '2027-01-06T09:00:00.000Z',
    });
  });

  it('a status changed by the system (the deadline close) names "System"', async () => {
    const { service } = setup({
      job: row({
        status: JobStatus.CLOSED,
        closedAt: new Date('2027-01-14T21:59:59.999Z'),
        closedHow: 'DEADLINE',
        statusChangedAt: new Date('2027-01-14T22:05:00.000Z'),
      }),
    });
    expect((await refusal(service.publish('job-1'))).params).toMatchObject({
      by: 'System',
      byKind: 'system',
    });
  });

  it('archiving an Open job (the screen still showed it Closed): 409 JOB_STATUS_CHANGED', async () => {
    const { service } = setup({ job: row({ status: JobStatus.OPEN, deadline: null }) });
    expect((await refusal(service.archive('job-1'))).code).toBe(ErrorCode.JOB_STATUS_CHANGED);
  });

  it('archiving an Open job past its deadline: 409 JOB_CLOSE_FIRST, not a stale-status message', async () => {
    const { service, updates } = setup({
      job: row({ status: JobStatus.OPEN }),
      now: '2027-01-15T08:00:00.000Z',
    });
    const e = await refusal(service.archive('job-1'));
    expect([e.code, e.getStatus()]).toEqual([ErrorCode.JOB_CLOSE_FIRST, 409]);
    expect(updates).toEqual([]);
  });
});

describe('JobsService — close and reopen', () => {
  it('close by hand: closed at = now, how = by hand; close again: no-op', async () => {
    const { service, recorded } = setup({ job: row({ status: JobStatus.OPEN, deadline: null }) });
    const closed = await service.close('job-1');
    expect(closed.closedAt).toBe('2027-01-05T08:00:00.000Z');
    expect(closed.closedHow).toBe('BY_HAND');
    await service.close('job-1');
    expect(written(recorded).map((r) => r.action)).toEqual(['recruitment.job.close']);
  });

  it('G-11 — closing by hand after midnight past the deadline keeps the deadline day’s end', async () => {
    const { service } = setup({
      job: row({ status: JobStatus.OPEN }),
      now: '2027-01-14T22:02:00.000Z', // 15 Jan 00:02 Cairo
    });
    const closed = await service.close('job-1');
    expect(closed.closedAt).toBe('2027-01-14T21:59:59.999Z');
    expect(closed.closedHow).toBe('DEADLINE');
  });

  it('T3 (lead, 2026-12-03) — closing by hand past the deadline tells the other managers as the nightly run would: same notification, same dedupe key, the closer left out', async () => {
    const { service, notified } = setup({
      job: row({ status: JobStatus.OPEN }),
      archive: { inProgress: 3, hiredWithoutEmployee: 0 },
      now: '2027-01-14T22:02:00.000Z', // 15 Jan 00:02 Cairo, before the 00:05 run
    });
    await service.close('job-1');
    expect(notified).toEqual([
      {
        type: 'recruitment.job.closed_at_deadline',
        subject: { entityType: 'recruitment_job', entityId: 'job-1' },
        params: { job: { en: 'Maths teacher', ar: 'مدرس رياضيات' }, count: 3 },
        dedupeKey: 'job_closed:job-1:2027-01-14T21:59:59.999Z',
        actorId: 'user-1',
        now: new Date('2027-01-14T22:02:00.000Z'),
      },
    ]);
  });

  it('T3 — closing by hand before the deadline, or a second close, tells no one', async () => {
    const before = setup({ job: row({ status: JobStatus.OPEN }), now: '2027-01-10T08:00:00.000Z' });
    await before.service.close('job-1');
    await before.service.close('job-1');
    expect(before.notified).toEqual([]);
  });

  it('E4 — reopen keeping the passed deadline: 400 JOB_DEADLINE_PASSED; with a new one: Open, closed-at cleared', async () => {
    const job = row({
      status: JobStatus.CLOSED,
      closedAt: new Date('2027-01-14T21:59:59.999Z'),
      closedHow: 'DEADLINE',
    });
    const { service } = setup({ job, now: '2027-01-20T08:00:00.000Z' });
    expect((await refusal(service.reopen('job-1', { deadline: '2027-01-14' }))).code).toBe(
      ErrorCode.JOB_DEADLINE_PASSED,
    );
    const reopened = await service.reopen('job-1', { deadline: '2027-01-31' });
    expect(reopened.status).toBe(JobStatus.OPEN);
    expect(reopened.deadline).toBe('2027-01-31');
    expect(reopened.closedAt).toBeNull();
    expect(reopened.closedHow).toBeNull();
  });

  it('S4 — reopen_closed_job_needs_a_valid_deadline: a cleared deadline also reopens', async () => {
    const { service } = setup({
      job: row({
        status: JobStatus.CLOSED,
        closedAt: new Date('2027-06-30T20:59:59.999Z'),
        closedHow: 'DEADLINE',
      }),
      now: '2027-07-05T08:00:00.000Z',
    });
    expect((await service.reopen('job-1', { deadline: null })).status).toBe(JobStatus.OPEN);
  });

  it('S4 — reopening resolves the closed-at-deadline notification (T3), done by who reopened; a refused reopen resolves nothing', async () => {
    const job = row({
      status: JobStatus.CLOSED,
      closedAt: new Date('2027-06-30T20:59:59.999Z'),
      closedHow: 'DEADLINE',
    });
    const { service, resolved } = setup({ job, now: '2027-07-05T08:00:00.000Z' });
    await refusal(service.reopen('job-1', { deadline: '2027-06-30' }));
    expect(resolved).toEqual([]);
    await service.reopen('job-1', { deadline: '2027-07-31' });
    expect(resolved).toEqual([
      {
        type: 'recruitment.job.closed_at_deadline',
        subject: { entityType: 'recruitment_job', entityId: 'job-1' },
        resolution: 'done',
        byUserId: 'user-1',
        now: new Date('2027-07-05T08:00:00.000Z'),
      },
    ]);
  });

  it('E3 — reopen twice: the second is a no-op (even with another deadline)', async () => {
    const { service, updates } = setup({ job: row({ status: JobStatus.OPEN }) });
    await service.reopen('job-1', { deadline: '2027-01-01' });
    expect(updates).toEqual([]);
  });
});

describe('JobsService — archive (G-1)', () => {
  const closed = () =>
    row({
      status: JobStatus.CLOSED,
      closedAt: new Date('2027-01-20T08:00:00.000Z'),
      closedHow: 'BY_HAND',
    });

  it('E5 — 2 in Interview: 409 JOB_HAS_OPEN_APPLICATIONS count 2', async () => {
    const { service } = setup({
      job: closed(),
      archive: { inProgress: 2, hiredWithoutEmployee: 0 },
    });
    const e = await refusal(service.archive('job-1'));
    expect([e.code, e.params]).toEqual([ErrorCode.JOB_HAS_OPEN_APPLICATIONS, { count: 2 }]);
  });

  it('E6 — a hire without an employee record: 409 JOB_HAS_HIRES_WITHOUT_EMPLOYEE count 1; then archived', async () => {
    const refused = setup({ job: closed(), archive: { inProgress: 0, hiredWithoutEmployee: 1 } });
    const e = await refusal(refused.service.archive('job-1'));
    expect([e.code, e.params]).toEqual([ErrorCode.JOB_HAS_HIRES_WITHOUT_EMPLOYEE, { count: 1 }]);
    const ok = setup({ job: closed() });
    const archived = await ok.service.archive('job-1');
    expect(archived.status).toBe(JobStatus.ARCHIVED);
    expect(archived.archivedAt).toBe('2027-01-05T08:00:00.000Z');
    // Archived: fully read-only.
    expect((await refusal(ok.service.update('job-1', { titleEn: 'x' }))).code).toBe(
      ErrorCode.JOB_ARCHIVED,
    );
    expect((await refusal(ok.service.reopen('job-1', { deadline: null }))).code).toBe(
      ErrorCode.JOB_ARCHIVED,
    );
    expect(() => ok.service.assertNotArchived(archived as never)).toThrow(CodedException);
  });

  it('archiving resolves the closed-at-deadline notification (T3); a refused archive resolves nothing', async () => {
    const refused = setup({ job: closed(), archive: { inProgress: 1, hiredWithoutEmployee: 0 } });
    await refusal(refused.service.archive('job-1'));
    expect(refused.resolved).toEqual([]);
    const ok = setup({ job: closed() });
    await ok.service.archive('job-1');
    expect(ok.resolved).toEqual([
      expect.objectContaining({
        type: 'recruitment.job.closed_at_deadline',
        subject: { entityType: 'recruitment_job', entityId: 'job-1' },
        resolution: 'done',
      }),
    ]);
  });
});

describe('JobsService — edit', () => {
  it('E9 — add a question after the first application: 409 JOB_QUESTIONS_LOCKED; a label fix is saved', async () => {
    const { service, repository } = setup({
      job: row({ status: JobStatus.OPEN }),
      hasApplications: true,
    });
    const add = [
      {
        id: 'q1',
        labelEn: 'Years?',
        labelAr: 'سنوات؟',
        type: 'SHORT_TEXT' as const,
        required: true,
      },
      { labelEn: 'New', labelAr: 'جديد', type: 'YES_NO' as const, required: false },
    ];
    expect((await refusal(service.update('job-1', { questions: add }))).code).toBe(
      ErrorCode.JOB_QUESTIONS_LOCKED,
    );
    const fix = [
      {
        id: 'q1',
        labelEn: 'Years of teaching?',
        labelAr: 'سنوات؟',
        type: 'SHORT_TEXT' as const,
        required: true,
      },
    ];
    await service.update('job-1', { questions: fix });
    expect(repository.replaceQuestions).toHaveBeenCalledWith('job-1', [
      expect.objectContaining({ id: 'q1', labelEn: 'Years of teaching?' }),
    ]);
  });

  it('a question id from another job: 400', async () => {
    const { service } = setup();
    await expect(
      service.update('job-1', {
        questions: [
          { id: 'not-ours', labelEn: 'x', labelAr: 'س', type: 'SHORT_TEXT', required: false },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('save twice: the second changes nothing and writes no entry', async () => {
    const { service, updates, recorded } = setup();
    await service.update('job-1', { titleEn: 'Maths teacher', openings: 1 });
    expect(updates).toEqual([]);
    expect(written(recorded)).toEqual([]);
    expect(recorded.map((r) => r.action)).toEqual(['recruitment.job.update']);
  });

  it('a published job keeps what publishing needs: clearing its only description is 400', async () => {
    const { service } = setup({ job: row({ status: JobStatus.OPEN }) });
    await expect(service.update('job-1', { descriptionEn: null })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('an Open job’s deadline can’t move into the past', async () => {
    const { service } = setup({
      job: row({ status: JobStatus.OPEN }),
      now: '2027-01-10T08:00:00.000Z',
    });
    expect((await refusal(service.update('job-1', { deadline: '2027-01-09' }))).code).toBe(
      ErrorCode.JOB_DEADLINE_PASSED,
    );
  });

  it('long texts are recorded as fingerprints, never the text', async () => {
    const { service, recorded } = setup();
    await service.update('job-1', { descriptionEn: 'A secret-free but long description.' });
    const after = recorded[0].after as Record<string, unknown>;
    expect(after.descriptionEn).toMatch(/^#[0-9a-f]{12}$/);
    expect(JSON.stringify(recorded)).not.toContain('long description');
  });

  it('the department, stage and job title are recorded by their two names, never their ids (T22)', async () => {
    const { service, recorded } = setup({
      job: row({ jobTitleId: 'jt-1', jobTitle: { id: 'jt-1', nameEn: 'Teacher', nameAr: 'معلم', isActive: true } }),
    });
    await service.update('job-1', { openings: 2 });
    for (const side of [recorded[0].before, recorded[0].after] as Record<string, unknown>[]) {
      expect(side).toMatchObject({
        departmentId: { nameEn: 'Teaching', nameAr: 'التدريس' },
        stageId: { nameEn: 'Primary', nameAr: 'ابتدائي' },
        jobTitleId: { nameEn: 'Teacher', nameAr: 'معلم' },
      });
    }
    expect(JSON.stringify(recorded[0])).not.toContain(DEPT);
    expect(JSON.stringify(recorded[0])).not.toContain(PRIMARY);
  });
});

describe('JobsService — hidden list items (G-20)', () => {
  it('E10c — a hidden stage on a new job: 400 LIST_ITEM_HIDDEN; a missing job title: 400', async () => {
    const { service } = setup();
    const input = { ...jobInputSchema.parse({ titleEn: 'x' }), stageId: 'hidden-stage' };
    expect((await refusal(service.create(input))).code).toBe(ErrorCode.LIST_ITEM_HIDDEN);
    const missing = jobInputSchema.parse({ titleEn: 'x' });
    expect((await refusal(service.create({ ...missing, jobTitleId: 'missing' }))).code).toBe(
      ErrorCode.FOREIGN_KEY_VIOLATION,
    );
  });

  it('E10c — a job keeping a stage hidden since saves; changing to a hidden one is refused', async () => {
    const { service, repository } = setup({
      job: row({
        stage: { id: PRIMARY, nameEn: 'P', nameAr: 'ب', isActive: false, isNoStage: false },
      }),
    });
    await service.update('job-1', { titleEn: 'Maths teacher (Grade 4)' });
    expect(repository.listItems).toHaveBeenLastCalledWith({
      departmentId: undefined,
      stageId: undefined,
      jobTitleId: undefined,
    });
    expect((await refusal(service.update('job-1', { stageId: 'hidden-stage' }))).code).toBe(
      ErrorCode.LIST_ITEM_HIDDEN,
    );
  });
});

describe('JobsService — delete and copy', () => {
  it('E8 — delete an Open job: 409 JOB_NOT_DRAFT; a draft is deleted with one entry', async () => {
    const open = setup({ job: row({ status: JobStatus.OPEN }) });
    expect((await refusal(open.service.remove('job-1'))).code).toBe(ErrorCode.JOB_NOT_DRAFT);
    const draft = setup();
    await draft.service.remove('job-1');
    expect(draft.repository.delete).toHaveBeenCalledWith('job-1');
    expect(draft.recorded.map((r) => r.action)).toEqual(['recruitment.job.delete']);
  });

  it('G-17 / G-20 — a copy leaves a stage, department or job title hidden since empty', async () => {
    const { service, repository } = setup({
      job: row({
        jobTitleId: 'jt-1',
        department: { id: DEPT, nameEn: 'T', nameAr: 'ت', isActive: false },
        stage: { id: PRIMARY, nameEn: 'P', nameAr: 'ب', isActive: false, isNoStage: false },
        jobTitle: { id: 'jt-1', nameEn: 'Teacher', nameAr: 'معلم', isActive: false },
      }),
    });
    await service.copy('job-1');
    const [, data] = (repository.create as jest.Mock).mock.calls[0] as [string, JobData];
    expect(data).toMatchObject({
      departmentId: null,
      stageId: null,
      jobTitleId: null,
      titleEn: 'Maths teacher',
    });
    // The source is only read: no row lock.
    expect(repository.lock).not.toHaveBeenCalled();
  });

  it('G-17 — a copy keeps the visible ones', async () => {
    const { service, repository } = setup({
      job: row({
        jobTitleId: 'jt-1',
        jobTitle: { id: 'jt-1', nameEn: 'Teacher', nameAr: 'معلم', isActive: true },
      }),
    });
    await service.copy('job-1');
    const [, data] = (repository.create as jest.Mock).mock.calls[0] as [string, JobData];
    expect(data).toMatchObject({ departmentId: DEPT, stageId: PRIMARY, jobTitleId: 'jt-1' });
  });

  it('E10b / G-17 — copy an Open job with a deadline, and an Archived one: drafts with every field but the deadline', async () => {
    for (const status of [JobStatus.OPEN, JobStatus.ARCHIVED]) {
      const { service, repository, recorded } = setup({ job: row({ status }) });
      const copy = await service.copy('job-1');
      expect(copy.status).toBe(JobStatus.DRAFT);
      expect(copy.deadline).toBeNull();
      expect(copy.publishedAt).toBeNull();
      const [, data, questions] = (repository.create as jest.Mock).mock.calls[0] as [
        string,
        JobData,
        unknown[],
      ];
      expect(data).toMatchObject({
        titleEn: 'Maths teacher',
        departmentId: DEPT,
        stageId: PRIMARY,
        deadline: null,
        openings: 1,
      });
      expect(questions).toEqual([
        { labelEn: 'Years?', labelAr: 'سنوات؟', type: 'SHORT_TEXT', required: true },
      ]);
      expect(recorded[0]).toMatchObject({
        action: 'recruitment.job.copy',
        after: expect.objectContaining({ copiedFrom: { nameEn: 'Maths teacher', nameAr: 'مدرس رياضيات' } }),
      });
    }
  });
});

describe('JobsService — scope (§2)', () => {
  it('E10 — a job outside the caller’s stages: 404 JOB_NOT_FOUND on read and write', async () => {
    const { service } = setup({ scope: { kind: 'stages', stageIds: [KG] } });
    expect((await refusal(service.get('job-1'))).code).toBe(ErrorCode.JOB_NOT_FOUND);
    expect((await refusal(service.publish('job-1'))).getStatus()).toBe(404);
    expect((await refusal(service.copy('job-1'))).code).toBe(ErrorCode.JOB_NOT_FOUND);
  });

  it('E10 — a job with no stage is outside every stage scope', async () => {
    const { service } = setup({
      job: row({ stageId: null, stage: null }),
      scope: { kind: 'stages', stageIds: [PRIMARY] },
    });
    expect((await refusal(service.get('job-1'))).code).toBe(ErrorCode.JOB_NOT_FOUND);
  });

  it('a stage-scoped manager can’t move a job’s stage out of their reach (404), nor clear it', async () => {
    const { service, updates } = setup({ scope: { kind: 'stages', stageIds: [PRIMARY] } });
    expect((await refusal(service.update('job-1', { stageId: KG }))).code).toBe(
      ErrorCode.JOB_NOT_FOUND,
    );
    expect((await refusal(service.update('job-1', { stageId: null }))).code).toBe(
      ErrorCode.JOB_NOT_FOUND,
    );
    expect(updates).toEqual([]);
  });

  it('a stage-scoped manager can’t create a job outside their stages', async () => {
    const { service } = setup({ scope: { kind: 'stages', stageIds: [PRIMARY] } });
    expect((await refusal(service.create(jobInputSchema.parse({ stageId: KG })))).code).toBe(
      ErrorCode.JOB_NOT_FOUND,
    );
    expect((await refusal(service.create(jobInputSchema.parse({})))).code).toBe(
      ErrorCode.JOB_NOT_FOUND,
    );
    await expect(service.create(jobInputSchema.parse({ stageId: PRIMARY }))).resolves.toMatchObject(
      { status: JobStatus.DRAFT },
    );
  });

  it('unknown id: 404 JOB_NOT_FOUND', async () => {
    const { service } = setup({ job: null });
    expect((await refusal(service.get('nope'))).code).toBe(ErrorCode.JOB_NOT_FOUND);
    expect((await refusal(service.close('nope'))).code).toBe(ErrorCode.JOB_NOT_FOUND);
  });
});

describe('JobsService — other stages ("Also teaches in", owner 2026-12-05)', () => {
  const SECONDARY = '44444444-4444-4444-8444-444444444444';

  it('E1 — a new job with its main stage among the other stages, or one twice: 400 INVALID_OTHER_STAGES', async () => {
    const { service, repository } = setup();
    const main = await refusal(service.create(jobInputSchema.parse({ stageId: PRIMARY, otherStageIds: [PRIMARY] })));
    expect([main.getStatus(), main.code]).toEqual([400, ErrorCode.INVALID_OTHER_STAGES]);
    const twice = await refusal(service.create(jobInputSchema.parse({ stageId: PRIMARY, otherStageIds: [KG, KG] })));
    expect(twice.code).toBe(ErrorCode.INVALID_OTHER_STAGES);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('E2, E3 — an unknown or a hidden stage newly picked: 400 INVALID_OTHER_STAGES', async () => {
    const { service } = setup();
    for (const id of ['missing-stage', 'hidden-stage']) {
      const input = { ...jobInputSchema.parse({ stageId: PRIMARY }), otherStageIds: [id] };
      expect((await refusal(service.create(input))).code).toBe(ErrorCode.INVALID_OTHER_STAGES);
    }
  });

  it('a new job saves its other stages, and its create entry names them in both languages', async () => {
    const { service, repository, recorded } = setup();
    await service.create(jobInputSchema.parse({ stageId: PRIMARY, otherStageIds: [KG, SECONDARY] }));
    const call = (repository.create as jest.Mock).mock.calls[0] as unknown[];
    expect(call[3]).toEqual([KG, SECONDARY]);
    expect(recorded[0].action).toBe('recruitment.job.create');
  });

  it('an edit of the other stages alone replaces them and records the names; the same list again writes nothing', async () => {
    const { service, repository, recorded } = setup({ job: row({ otherStages: [{ stage: stageRef(KG) }] }) });
    await service.update('job-1', { otherStageIds: [KG, SECONDARY] });
    expect(repository.replaceOtherStages).toHaveBeenCalledWith('job-1', [KG, SECONDARY]);
    const entry = recorded[0] as { before: { otherStageIds: unknown[] }; after: { otherStageIds: unknown[] } };
    expect(entry.before.otherStageIds).toEqual([{ nameEn: stageRef(KG).nameEn, nameAr: stageRef(KG).nameAr }]);
    expect(entry.after.otherStageIds).toHaveLength(2);
    (repository.replaceOtherStages as jest.Mock).mockClear();
    await service.update('job-1', { otherStageIds: [SECONDARY, KG] });
    expect(repository.replaceOtherStages).not.toHaveBeenCalled();
  });

  it('E4 — the main stage changed to one of the other stages (others not sent): it leaves them', async () => {
    const { service, repository } = setup({ job: row({ otherStages: [{ stage: stageRef(KG) }, { stage: stageRef(SECONDARY) }] }) });
    await service.update('job-1', { stageId: KG });
    expect(repository.replaceOtherStages).toHaveBeenCalledWith('job-1', [SECONDARY]);
  });

  it('E3 — a hidden other stage the job already has stays on an edit', async () => {
    const { service, repository } = setup({ job: row({ otherStages: [{ stage: stageRef('hidden-stage', false) }] }) });
    await service.update('job-1', { otherStageIds: ['hidden-stage', KG] });
    expect(repository.replaceOtherStages).toHaveBeenCalledWith('job-1', ['hidden-stage', KG]);
  });

  it('E6 — a copy leaves out an other stage hidden since and keeps the visible ones', async () => {
    const { service, repository } = setup({
      job: row({ otherStages: [{ stage: stageRef(KG, false) }, { stage: stageRef(SECONDARY) }] }),
    });
    await service.copy('job-1');
    const call = (repository.create as jest.Mock).mock.calls[0] as unknown[];
    expect(call[3]).toEqual([SECONDARY]);
  });

  it('E7, E8 — a head of an other stage sees the job; a head of an unrelated stage gets 404', async () => {
    const job = row({ otherStages: [{ stage: stageRef(KG) }] });
    await expect(setup({ job, scope: { kind: 'stages', stageIds: [KG] } }).service.get('job-1')).resolves.toMatchObject({
      otherStages: [expect.objectContaining({ id: KG })],
    });
    expect((await refusal(setup({ job, scope: { kind: 'stages', stageIds: [SECONDARY] } }).service.get('job-1'))).code).toBe(
      ErrorCode.JOB_NOT_FOUND,
    );
  });

  it('E11 — a stage-scoped manager keeps the job in reach through an other stage; dropping their only stage is 404', async () => {
    const reach = setup({ scope: { kind: 'stages', stageIds: [PRIMARY] } });
    await expect(reach.service.update('job-1', { stageId: KG, otherStageIds: [PRIMARY] })).resolves.toBeDefined();
    const out = setup({ scope: { kind: 'stages', stageIds: [PRIMARY] } });
    expect((await refusal(out.service.update('job-1', { stageId: KG, otherStageIds: [SECONDARY] }))).code).toBe(
      ErrorCode.JOB_NOT_FOUND,
    );
    expect(out.repository.replaceOtherStages).not.toHaveBeenCalled();
  });

  it('E9 — the "no stage" entry among a job’s stages gives a scoped manager no reach (as jobInScope)', async () => {
    const { service, repository } = setup({ scope: { kind: 'stages', stageIds: ['no-stage'] } });
    const input = { ...jobInputSchema.parse({ stageId: PRIMARY }), otherStageIds: ['no-stage'] };
    expect((await refusal(service.create(input))).code).toBe(ErrorCode.JOB_NOT_FOUND);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('E9 — the "no stage" entry isn’t listed among the job’s other stages', async () => {
    const job = row({ otherStages: [{ stage: stageRef('no-stage', true, true) }, { stage: stageRef(KG) }] });
    const got = await setup({ job }).service.get('job-1');
    expect(got.otherStages.map((s) => s.id)).toEqual([KG]);
  });
});

import { AuditEntityType } from '@school-erp/shared';
import { AuditRecordAccess } from '../../../core/audit';
import type { JobScope } from '../jobs/jobs.pure';
import type { JobsRepository } from '../jobs/repositories/jobs.repository';
import type { RecruitmentAccessService } from './recruitment-access.service';
import { RecruitmentAuditAccess } from './recruitment-audit-access';

/*
 * A job's audit entries follow `recruitment.jobs.view`'s reach (§2, §9): a stage head's Activity and
 * a job's History hold only their stages' jobs (G-21); someone without the key reads none.
 */

function setup(scope: JobScope) {
  const audit = new AuditRecordAccess();
  const access = {
    scope: jest.fn(() => Promise.resolve(scope)),
  } as unknown as RecruitmentAccessService;
  const jobs = {
    idsInScope: jest.fn((s: JobScope) =>
      Promise.resolve(s.kind === 'stages' ? ['job-primary'] : []),
    ),
  } as unknown as JobsRepository;
  new RecruitmentAuditAccess(audit, access, jobs).onModuleInit();
  return audit;
}

describe('RecruitmentAuditAccess', () => {
  it('a whole-school viewer reads every job’s entries', async () => {
    expect(await setup({ kind: 'all' }).restrictions()).toEqual([]);
  });

  it('G-21 — a stage head reads only their stages’ jobs’ entries', async () => {
    const audit = setup({ kind: 'stages', stageIds: ['primary', 'kg'] });
    expect(await audit.restrictions()).toEqual([
      { entityType: AuditEntityType.RECRUITMENT_JOB, ids: ['job-primary'] },
    ]);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_JOB, 'job-primary')).toBe(true);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_JOB, 'job-kg-elsewhere')).toBe(false);
  });

  it('G-19 — without the key: none', async () => {
    expect(await setup({ kind: 'none' }).restrictions()).toEqual([
      { entityType: AuditEntityType.RECRUITMENT_JOB, ids: [] },
    ]);
  });
});

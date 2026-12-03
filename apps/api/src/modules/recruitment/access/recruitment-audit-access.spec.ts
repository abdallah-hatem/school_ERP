import { AuditEntityType } from '@school-erp/shared';
import { AuditRecordAccess } from '../../../core/audit';
import type { ApplicationRecordsRepository } from '../applications/repositories/application-records.repository';
import type { JobScope } from '../jobs/jobs.pure';
import type { JobsRepository } from '../jobs/repositories/jobs.repository';
import type { RecruitmentAccessService } from './recruitment-access.service';
import { RecruitmentAuditAccess } from './recruitment-audit-access';

/*
 * A job's audit entries follow `recruitment.jobs.view`'s reach (§2, §9): a stage head's Activity and
 * a job's History hold only their stages' jobs (G-21); someone without the key reads none. An
 * application's entries (T4) follow `recruitment.applications.view` on its job the same way.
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
  const applications = {
    idsInScope: jest.fn((s: JobScope) => Promise.resolve(s.kind === 'stages' ? ['app-primary'] : [])),
  } as unknown as ApplicationRecordsRepository;
  new RecruitmentAuditAccess(audit, access, jobs, applications).onModuleInit();
  return { audit, access };
}

describe('RecruitmentAuditAccess', () => {
  it('a whole-school viewer reads every job’s and application’s entries', async () => {
    expect(await setup({ kind: 'all' }).audit.restrictions()).toEqual([]);
  });

  it('G-21 — a stage head reads only their stages’ jobs’ and applications’ entries', async () => {
    const { audit, access } = setup({ kind: 'stages', stageIds: ['primary', 'kg'] });
    expect(await audit.restrictions()).toEqual([
      { entityType: AuditEntityType.RECRUITMENT_JOB, ids: ['job-primary'] },
      { entityType: AuditEntityType.RECRUITMENT_APPLICATION, ids: ['app-primary'] },
    ]);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_JOB, 'job-primary')).toBe(true);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_JOB, 'job-kg-elsewhere')).toBe(false);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_APPLICATION, 'app-primary')).toBe(true);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_APPLICATION, 'app-elsewhere')).toBe(false);
    expect(access.scope).toHaveBeenCalledWith('recruitment.applications.view');
  });

  it('G-19 — without the key: none', async () => {
    expect(await setup({ kind: 'none' }).audit.restrictions()).toEqual([
      { entityType: AuditEntityType.RECRUITMENT_JOB, ids: [] },
      { entityType: AuditEntityType.RECRUITMENT_APPLICATION, ids: [] },
    ]);
  });
});

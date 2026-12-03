import { AuditEntityType } from '@school-erp/shared';
import { AuditRecordAccess } from '../../../core/audit';
import type { ApplicationsRepository } from '../applications/repositories/applications.repository';
import type { JobScope } from '../jobs/jobs.pure';
import type { JobsRepository } from '../jobs/repositories/jobs.repository';
import type { OwnContact, RecruitmentAccessService } from './recruitment-access.service';
import { RecruitmentAuditAccess } from './recruitment-audit-access';

/*
 * A job's audit entries follow `recruitment.jobs.view`'s reach (§2, §9): a stage head's Activity and
 * a job's History hold only their stages' jobs (G-21); someone without the key reads none. An
 * application's entries follow `recruitment.applications.view` on its job the same way, and never
 * show the reader's own application (G-6, T5).
 */

function setup(scope: JobScope, own: OwnContact | null = null) {
  const audit = new AuditRecordAccess();
  const access = {
    scope: jest.fn(() => Promise.resolve(scope)),
    ownContact: jest.fn(() => Promise.resolve(own)),
  } as unknown as RecruitmentAccessService;
  const jobs = {
    idsInScope: jest.fn((s: JobScope) =>
      Promise.resolve(s.kind === 'stages' ? ['job-primary'] : []),
    ),
  } as unknown as JobsRepository;
  const applications = {
    // The repository leaves the reader's own application out (`notOwnWhere`).
    idsVisible: jest.fn((s: JobScope, o: OwnContact | null) => {
      const ids = s.kind === 'stages' ? ['app-primary', 'app-own'] : ['app-primary', 'app-kg', 'app-own'];
      return Promise.resolve(o ? ids.filter((id) => id !== 'app-own') : ids);
    }),
    ownIds: jest.fn(() => Promise.resolve(['app-own'])),
    idsMatching: jest.fn((q: string) => Promise.resolve(q === 'APP-0042' ? ['app-42'] : [])),
  } as unknown as ApplicationsRepository;
  new RecruitmentAuditAccess(audit, access, jobs, applications).onModuleInit();
  return { audit, access, applications };
}

describe('RecruitmentAuditAccess', () => {
  it('a whole-school viewer with no linked employee reads every job’s and application’s entries', async () => {
    expect(await setup({ kind: 'all' }).audit.restrictions()).toEqual([]);
  });

  it('G-21 — a stage head reads only their stages’ jobs’ and applications’ entries', async () => {
    const { audit, access } = setup({ kind: 'stages', stageIds: ['primary', 'kg'] });
    expect(await audit.restrictions()).toEqual([
      { entityType: AuditEntityType.RECRUITMENT_JOB, ids: ['job-primary'] },
      { entityType: AuditEntityType.RECRUITMENT_APPLICATION, ids: ['app-primary', 'app-own'] },
    ]);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_JOB, 'job-primary')).toBe(true);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_JOB, 'job-kg-elsewhere')).toBe(false);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_APPLICATION, 'app-primary')).toBe(true);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_APPLICATION, 'app-elsewhere')).toBe(false);
    expect(access.scope).toHaveBeenCalledWith('recruitment.applications.view');
  });

  it('S21 / G-6 — a whole-school viewer with a linked employee doesn’t read their own application’s entries', async () => {
    const own = { emailNorm: 'karim@school.example', phoneNorm: '+201112223334' };
    const { audit, applications } = setup({ kind: 'all' }, own);
    // "All but mine": a short except list, not every application's id.
    expect(await audit.restrictions()).toEqual([
      { entityType: AuditEntityType.RECRUITMENT_APPLICATION, ids: ['app-own'], except: true },
    ]);
    expect(applications.idsVisible).not.toHaveBeenCalled();
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_APPLICATION, 'app-own')).toBe(false);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_APPLICATION, 'app-kg')).toBe(true);
    expect(await audit.canSee(AuditEntityType.RECRUITMENT_JOB, 'any-job')).toBe(true);
  });

  it('G-19 — without the key: none', async () => {
    expect(await setup({ kind: 'none' }).audit.restrictions()).toEqual([
      { entityType: AuditEntityType.RECRUITMENT_JOB, ids: [] },
      { entityType: AuditEntityType.RECRUITMENT_APPLICATION, ids: [] },
    ]);
  });

  it('Activity’s search finds an application by its reference (through the generated search columns)', async () => {
    const { audit } = setup({ kind: 'all' });
    expect(await audit.searchMatches('APP-0042')).toEqual([
      { entityType: AuditEntityType.RECRUITMENT_APPLICATION, ids: ['app-42'] },
    ]);
    expect(await audit.searchMatches('nobody')).toEqual([]);
  });
});

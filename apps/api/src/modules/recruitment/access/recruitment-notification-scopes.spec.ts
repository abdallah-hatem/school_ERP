import { PermissionScope } from '@school-erp/shared';
import type { NotificationsService } from '../../../core/notifications';
import type { UserScope } from '../../../core/permissions';
import type { JobsRepository } from '../jobs/repositories/jobs.repository';
import { RecruitmentNotificationScopes } from './recruitment-notification-scopes';

/* Which jobs a scoped recipient's recruitment notifications cover (§11 N5, §2): the job's stage. */

const STAGES = new Map([
  ['primary-job', { id: 'primary', isNoStage: false }],
  ['kg-job', { id: 'kg', isNoStage: false }],
  ['no-stage-job', { id: 'none', isNoStage: true }],
  ['null-stage-job', null],
]);

function makeScopes() {
  const jobs = {
    stagesOf: jest.fn((ids: string[]) =>
      Promise.resolve(new Map(ids.filter((id) => STAGES.has(id)).map((id) => [id, STAGES.get(id)!]))),
    ),
  };
  const notifications = { registerScopeResolver: jest.fn() };
  const scopes = new RecruitmentNotificationScopes(
    notifications as unknown as NotificationsService,
    jobs as unknown as JobsRepository,
  );
  return { scopes, jobs, notifications };
}

const scope = (s: PermissionScope, stageIds: string[] = []): UserScope => ({
  scope: s,
  employeeId: stageIds.length ? 'e-1' : null,
  stageId: stageIds[0] ?? null,
  stageIds,
});

const subjects = (...ids: string[]) => ids.map((entityId) => ({ entityType: 'recruitment_job', entityId }));

describe('RecruitmentNotificationScopes', () => {
  it('registers the resolver for recruitment_job at start-up', () => {
    const { scopes, notifications } = makeScopes();
    scopes.onModuleInit();
    expect(notifications.registerScopeResolver).toHaveBeenCalledWith('recruitment_job', expect.any(Function));
  });

  it('a stage scope covers its stages’ jobs ("also teaches in" too), never a no-stage job or an unknown one', async () => {
    const { scopes } = makeScopes();
    await expect(
      scopes.coverJobs(
        scope(PermissionScope.OWN_STAGE, ['primary', 'kg']),
        subjects('primary-job', 'kg-job', 'no-stage-job', 'null-stage-job', 'deleted-job'),
      ),
    ).resolves.toEqual([true, true, false, false, false]);
    await expect(
      scopes.coverJobs(scope(PermissionScope.OWN_STAGE, ['primary']), subjects('primary-job', 'kg-job')),
    ).resolves.toEqual([true, false]);
  });

  it('a team or self scope reaches no job (jobs have no team or owner), without reading the database', async () => {
    const { scopes, jobs } = makeScopes();
    for (const s of [PermissionScope.OWN_TEAM, PermissionScope.SELF]) {
      await expect(scopes.coverJobs(scope(s, ['primary']), subjects('primary-job'))).resolves.toEqual([false]);
    }
    expect(jobs.stagesOf).not.toHaveBeenCalled();
  });
});

import { AuditRecordAccess } from './audit-record-access';

/*
 * Which records' entries the viewer may read, as modules register it: every one, some ids, or
 * every one but a few (`{ except }` — recruitment's "all applications but one's own", G-6).
 */
describe('AuditRecordAccess', () => {
  it('"all" restricts nothing; an id list keeps only those ids', async () => {
    const access = new AuditRecordAccess();
    access.register('employee', () => Promise.resolve('all'));
    access.register('penalty', () => Promise.resolve(['p1']));
    expect(await access.restrictions()).toEqual([{ entityType: 'penalty', ids: ['p1'] }]);
    expect(await access.canSee('employee', 'anyone')).toBe(true);
    expect(await access.canSee('penalty', 'p1')).toBe(true);
    expect(await access.canSee('penalty', 'p2')).toBe(false);
  });

  it('{ except } hides only the listed records; an empty except list is no restriction', async () => {
    const access = new AuditRecordAccess();
    access.register('recruitment_application', () => Promise.resolve({ except: ['mine'] }));
    access.register('recruitment_job', () => Promise.resolve({ except: [] }));
    expect(await access.restrictions()).toEqual([
      { entityType: 'recruitment_application', ids: ['mine'], except: true },
    ]);
    expect(await access.canSee('recruitment_application', 'mine')).toBe(false);
    expect(await access.canSee('recruitment_application', 'someone-else')).toBe(true);
    expect(await access.canSee('recruitment_job', 'any')).toBe(true);
  });
});

import { AuditEntityType, JobClosedHow, JobStatus } from '@school-erp/shared';
import type { AuditService } from '../../../core/audit';
import type { NotificationsService } from '../../../core/notifications';
import type { AfterCommit } from '../../../database/transactions';
import { JobsCloseDueJob } from './jobs-close-due.job';
import { deadlineClosedAt, JOB_CLOSED_AT_DEADLINE } from './jobs.pure';
import type { JobsRepository } from './repositories/jobs.repository';

/*
 * The nightly deadline close (plan T3, edge cases E12–E14, spec → F5, G-11, G-16). The repository,
 * audit and notifications are fakes: each job is one transaction, re-checked under its row lock.
 * The SQL selection (deadline before today) and the real transactions are covered by the e2e.
 */

interface FakeJob {
  id: string;
  status: JobStatus;
  deadline: string | null;
  closedAt: Date | null;
  closedHow: string | null;
  inProgress: number;
  titleEn: string;
  titleAr: string;
}

function job(id: string, over: Partial<FakeJob> = {}): FakeJob {
  return {
    id,
    status: JobStatus.OPEN,
    deadline: '2027-01-14',
    closedAt: null,
    closedHow: null,
    inProgress: 0,
    titleEn: 'Maths teacher',
    titleAr: 'مدرس رياضيات',
    ...over,
  };
}

/** What `JobRunner` keeps of a failed run: the thrown error's stack, cut to 4,000 characters. */
const jobErrorText = (e: Error) => (e.stack ?? `${e.name}: ${e.message}`).slice(0, 4000);

/** Cairo is UTC+2 in winter, UTC+3 in summer: `at('2027-01-15', '00:05')` is that school time. */
const cairo = (iso: string) => new Date(iso);

function makeJob(
  jobs: FakeJob[],
  opts: { failOn?: string | ((id: string) => boolean); beforeLock?: (id: string) => void } = {},
) {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  let inTx = false;
  const transactions: string[] = [];
  const row = (j: FakeJob) => ({
    ...j,
    publicId: `PUB${j.id}`,
    deadline: j.deadline ? new Date(`${j.deadline}T00:00:00.000Z`) : null,
  });
  const repository = {
    // What the SQL does: Open, deadline before today (the e2e checks the query itself).
    dueForDeadlineClose: jest.fn((today: string) =>
      Promise.resolve(
        jobs
          .filter((j) => j.status === JobStatus.OPEN && j.deadline !== null && j.deadline < today)
          .map((j) => j.id),
      ),
    ),
    lock: jest.fn((id: string) => {
      if (!inTx) throw new Error('outside a transaction');
      opts.beforeLock?.(id);
      return Promise.resolve(byId.has(id));
    }),
    findById: jest.fn((id: string) => {
      const j = byId.get(id);
      return Promise.resolve(j ? row(j) : null);
    }),
    update: jest.fn((id: string, data: Partial<FakeJob>) => {
      const j = byId.get(id)!;
      const fails = typeof opts.failOn === 'function' ? opts.failOn(id) : id === opts.failOn;
      // A database error may quote a value it saw — here the job's title.
      if (fails) return Promise.reject(new Error(`db down while saving "${j.titleEn}"`));
      Object.assign(j, data);
      return Promise.resolve(row(j));
    }),
    archiveCounts: jest.fn((id: string) =>
      Promise.resolve({ inProgress: byId.get(id)!.inProgress, hiredWithoutEmployee: 0 }),
    ),
  };
  const audit = {
    record: jest.fn(() => {
      if (!inTx) throw new Error('outside a transaction');
      return Promise.resolve();
    }),
  };
  const notifications = {
    notify: jest.fn(() => {
      if (!inTx) throw new Error('outside a transaction');
      return Promise.resolve({ created: 3 });
    }),
  };
  const afterCommit = {
    inTransaction: jest.fn(async (fn: () => Promise<unknown>) => {
      transactions.push('tx');
      // A failed transaction rolls back: the fake keeps a copy to restore.
      const saved = jobs.map((j) => ({ ...j }));
      inTx = true;
      try {
        return await fn();
      } catch (e) {
        saved.forEach((s) => Object.assign(byId.get(s.id)!, s));
        throw e;
      } finally {
        inTx = false;
      }
    }),
  };
  const closeJob = new JobsCloseDueJob(
    repository as unknown as JobsRepository,
    audit as unknown as AuditService,
    notifications as unknown as NotificationsService,
    afterCommit as unknown as AfterCommit,
  );
  const runAt = (instant: Date) => {
    jest.spyOn(closeJob, 'now').mockReturnValue(instant);
    return closeJob.run();
  };
  return { closeJob, runAt, repository, audit, notifications, transactions, byId };
}

describe('JobsCloseDueJob (recruitment.jobs.close_due)', () => {
  it('E12 — deadline 14 Jan, run 15 Jan 00:05: Closed at the deadline, closed at 14 Jan 23:59:59.999 Cairo, one System entry, notification counting every application in progress', async () => {
    const { runAt, byId, audit, notifications } = makeJob([job('a', { inProgress: 2 })]);
    await runAt(cairo('2027-01-14T22:05:00Z')); // 15 Jan 00:05 Cairo (UTC+2)

    const a = byId.get('a')!;
    expect(a.status).toBe(JobStatus.CLOSED);
    expect(a.closedHow).toBe(JobClosedHow.DEADLINE);
    expect(a.closedAt?.toISOString()).toBe('2027-01-14T21:59:59.999Z');
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith({
      action: 'recruitment.job.close',
      entity: {
        type: AuditEntityType.RECRUITMENT_JOB,
        id: 'a',
        label: { en: 'Maths teacher', ar: 'مدرس رياضيات' },
      },
      before: { status: JobStatus.OPEN, closedHow: null },
      after: { status: JobStatus.CLOSED, closedHow: JobClosedHow.DEADLINE },
      actor: null,
    });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledWith({
      type: JOB_CLOSED_AT_DEADLINE,
      subject: { entityType: AuditEntityType.RECRUITMENT_JOB, entityId: 'a' },
      params: { job: { en: 'Maths teacher', ar: 'مدرس رياضيات' }, count: 2 },
      dedupeKey: 'job_closed:a:2027-01-14T21:59:59.999Z',
      actorId: null,
      now: cairo('2027-01-14T22:05:00Z'),
    });
  });

  it('E12 — the status change is by the System (no user) at the run’s moment', async () => {
    const { runAt, repository } = makeJob([job('a')]);
    await runAt(cairo('2027-01-14T22:05:00Z'));
    expect(repository.update).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({
        statusChangedById: null,
        statusChangedAt: cairo('2027-01-14T22:05:00Z'),
      }),
    );
  });

  it('E13 — the run of 15 Jan was missed (server down): the 16 Jan run still closes it, at the deadline day’s end, once', async () => {
    const { runAt, byId, audit, notifications } = makeJob([job('a')]);
    await runAt(cairo('2027-01-15T22:05:00Z')); // 16 Jan 00:05 Cairo
    expect(byId.get('a')!.closedAt?.toISOString()).toBe('2027-01-14T21:59:59.999Z');
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('E13 — down for days: every job due by then closes at its own deadline day’s end', async () => {
    const { runAt, byId } = makeJob([
      job('a', { deadline: '2027-01-10' }),
      job('b', { deadline: '2027-01-12' }),
      job('c', { deadline: '2027-01-14' }),
    ]);
    await runAt(cairo('2027-01-15T22:05:00Z'));
    expect([...byId.values()].map((j) => j.closedAt?.toISOString())).toEqual([
      '2027-01-10T21:59:59.999Z',
      '2027-01-12T21:59:59.999Z',
      '2027-01-14T21:59:59.999Z',
    ]);
  });

  it('E14 — a job closed by hand on 13 Jan (deadline 14 Jan) is not touched; no entry, no notification', async () => {
    const closedAt = cairo('2027-01-13T08:00:00Z');
    const { runAt, byId, audit, notifications } = makeJob([
      job('a', { status: JobStatus.CLOSED, closedAt, closedHow: JobClosedHow.BY_HAND }),
    ]);
    await runAt(cairo('2027-01-14T22:05:00Z'));
    expect(byId.get('a')).toMatchObject({ closedAt, closedHow: JobClosedHow.BY_HAND });
    expect(audit.record).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('E14 — closed by hand between the selection and its turn: re-checked under the row lock, left alone', async () => {
    const { runAt, byId, audit, notifications } = makeJob([job('a'), job('b')], {
      beforeLock: (id) => {
        if (id === 'b') Object.assign(byId.get('b')!, { status: JobStatus.CLOSED, closedHow: JobClosedHow.BY_HAND });
      },
    });
    await runAt(cairo('2027-01-14T22:05:00Z'));
    expect(byId.get('b')!.closedHow).toBe(JobClosedHow.BY_HAND);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('S3 — a job due today (deadline = today) and one with no deadline are untouched', async () => {
    const { runAt, byId, audit } = makeJob([
      job('b', { deadline: '2027-07-01' }),
      job('c', { deadline: null }),
    ]);
    await runAt(cairo('2027-06-30T21:05:00Z')); // 1 Jul 00:05 Cairo (summer, UTC+3)
    expect(byId.get('b')!.status).toBe(JobStatus.OPEN);
    expect(byId.get('c')!.status).toBe(JobStatus.OPEN);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('S3 — summer time: deadline 30 Jun 2027, closed at 30 Jun 23:59:59.999 Cairo = 20:59:59.999 UTC', async () => {
    const { runAt, byId } = makeJob([job('a', { deadline: '2027-06-30', inProgress: 4 })]);
    await runAt(cairo('2027-06-30T21:05:00Z'));
    expect(byId.get('a')!.closedAt?.toISOString()).toBe('2027-06-30T20:59:59.999Z');
  });

  it('G-16 — zero in progress: count 0 (the bell and the push show the title alone)', async () => {
    const { runAt, notifications } = makeJob([job('a', { inProgress: 0 })]);
    await runAt(cairo('2027-01-14T22:05:00Z'));
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ params: { job: { en: 'Maths teacher', ar: 'مدرس رياضيات' }, count: 0 } }),
    );
  });

  it('idempotent — a second run the same night closes nothing, records nothing, sends nothing', async () => {
    const { runAt, audit, notifications } = makeJob([job('a'), job('b', { deadline: '2027-01-13' })]);
    await runAt(cairo('2027-01-14T22:05:00Z'));
    await runAt(cairo('2027-01-14T22:35:00Z'));
    expect(audit.record).toHaveBeenCalledTimes(2);
    expect(notifications.notify).toHaveBeenCalledTimes(2);
  });

  it('one transaction per job; one failing job rolls back alone, the others still close, the run fails naming the id', async () => {
    const { runAt, byId, transactions, audit } = makeJob(
      [job('a'), job('b'), job('c')],
      { failOn: 'b' },
    );
    await expect(runAt(cairo('2027-01-14T22:05:00Z'))).rejects.toThrow(/1 job\(s\)[\s\S]*job b: /);
    expect(transactions).toHaveLength(3);
    expect(byId.get('a')!.status).toBe(JobStatus.CLOSED);
    expect(byId.get('b')!.status).toBe(JobStatus.OPEN);
    expect(byId.get('c')!.status).toBe(JobStatus.CLOSED);
    expect(audit.record).toHaveBeenCalledTimes(2);
  });

  it('the failure names job ids, never a title — even when the database error quotes one (Errors: ids and codes)', async () => {
    const { runAt } = makeJob([job('a', { titleEn: 'Secret title' }), job('b', { titleEn: 'Other title' })], {
      failOn: () => true,
    });
    const error = (await runAt(cairo('2027-01-14T22:05:00Z')).catch((e: unknown) => e)) as Error;
    const recorded = jobErrorText(error);
    expect(recorded).toContain('Deadline close failed for 2 job(s): a, b');
    expect(recorded).toContain('job a: Error');
    expect(recorded).not.toContain('Secret title');
    expect(recorded).not.toContain('Other title');
  });

  it('many failing jobs: every id is in the run’s record — the ids come first, before the 4,000-character cut', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const { runAt } = makeJob(ids.map((id) => job(id)), { failOn: () => true });
    const error = (await runAt(cairo('2027-01-14T22:05:00Z')).catch((e: unknown) => e)) as Error;
    const recorded = jobErrorText(error);
    expect(recorded.length).toBeLessThanOrEqual(4000);
    expect(recorded.split('\n')[0]).toBe(`Error: Deadline close failed for 60 job(s): ${ids.join(', ')}`);
    for (const id of ids) expect(recorded).toContain(id);
  });

  it('a failed job is retried by the next night’s run (still Open, still due)', async () => {
    const jobs = [job('a')];
    const first = makeJob(jobs, { failOn: 'a' });
    await expect(first.runAt(cairo('2027-01-14T22:05:00Z'))).rejects.toThrow();
    const second = makeJob(jobs);
    await second.runAt(cairo('2027-01-15T22:05:00Z'));
    expect(jobs[0].status).toBe(JobStatus.CLOSED);
    expect(jobs[0].closedAt?.toISOString()).toBe('2027-01-14T21:59:59.999Z');
  });

  it('a job deleted between the selection and its lock is skipped', async () => {
    const { runAt, repository, audit } = makeJob([job('a')]);
    repository.lock.mockResolvedValueOnce(false);
    await runAt(cairo('2027-01-14T22:05:00Z'));
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('“today” is the school’s day: 23:30 UTC on 14 Jan is already 15 Jan in Cairo', async () => {
    const { runAt, repository } = makeJob([]);
    await runAt(cairo('2027-01-14T23:30:00Z'));
    expect(repository.dueForDeadlineClose).toHaveBeenCalledWith('2027-01-15');
  });
});

describe('deadlineClosedAt on Egypt’s summer-time days', () => {
  it('29 Apr 2027 (the night clocks jump 00:00 → 01:00): its end is 29 Apr 23:59:59.999 Cairo (UTC+2) = 21:59:59.999 UTC', () => {
    expect(deadlineClosedAt('2027-04-29').toISOString()).toBe('2027-04-29T21:59:59.999Z');
  });

  it('30 Apr 2027 (starts at 01:00, summer time): its end is 23:59:59.999 Cairo (UTC+3) = 20:59:59.999 UTC', () => {
    expect(deadlineClosedAt('2027-04-30').toISOString()).toBe('2027-04-30T20:59:59.999Z');
  });

  it('28 Oct 2027, the last Thursday of October (23:00–23:59 happens twice): its end is the second 23:59:59.999 (UTC+2) = 21:59:59.999 UTC', () => {
    expect(deadlineClosedAt('2027-10-28').toISOString()).toBe('2027-10-28T21:59:59.999Z');
  });

  it('the 00:05 run of 30 Apr 2027 never happens (00:00–00:59 is skipped): the 1 May run closes the 29 Apr job at its deadline day’s end', async () => {
    const { runAt, byId } = makeJob([job('a', { deadline: '2027-04-29' })]);
    await runAt(cairo('2027-04-30T21:05:00Z')); // 1 May 00:05 Cairo (UTC+3)
    expect(byId.get('a')!.closedAt?.toISOString()).toBe('2027-04-29T21:59:59.999Z');
  });
});

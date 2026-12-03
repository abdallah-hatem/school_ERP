import { ApplicationDeletionReason, ApplicationStage, notificationDedupeKey } from '@school-erp/shared';
import type { AuditService } from '../../../core/audit';
import { JobRunFailedError } from '../../../core/jobs';
import type { NotificationsService } from '../../../core/notifications';
import type { FileStorageService, SettingsService } from '../../../core/settings';
import type { AfterCommit } from '../../../database/transactions';
import { ApplicationsPurgeJob } from './applications-purge.job';
import type { ApplicationsRepository } from './repositories/applications.repository';
import type { RetentionRepository } from './repositories/retention.repository';
import { ORPHAN_CV_GRACE_MS } from './retention.pure';
import { CvFileRemover } from './services/cv-file-remover';

/*
 * The nightly retention purge (plan T7; spec → Retention and the deletion job, F6; scenarios 29–31;
 * edge cases E37–E43). The repositories, files, audit and notifications are fakes: each application
 * is one transaction re-checked under its row lock; the CV goes after the commit, a failure leaves it
 * marked for the next night; the orphan sweep keeps fresh and referenced files. The SQL and real
 * transactions are covered by the e2e (test/recruitment-retention.e2e-spec.ts).
 */

interface FakeApp {
  id: string;
  reference: string;
  jobId: string;
  stage: ApplicationStage;
  decidedAt: Date | null;
  deletedAt: Date | null;
  cvUrl: string | null;
  cvPendingDelete: boolean;
  fullName: string | null;
  deletionReason: string | null;
}

let n = 0;
function app(over: Partial<FakeApp> = {}): FakeApp {
  n++;
  return {
    id: `app-${n}`,
    reference: `APP-${String(n).padStart(4, '0')}`,
    jobId: 'job-1',
    stage: ApplicationStage.REJECTED,
    // 5 Feb 2027 10:00 Cairo (UTC+2)
    decidedAt: new Date('2027-02-05T08:00:00Z'),
    deletedAt: null,
    cvUrl: `/files/recruitment-cvs/cv-${n}.pdf`,
    cvPendingDelete: false,
    fullName: 'Nour Hassan',
    deletionReason: null,
    ...over,
  };
}

interface Options {
  months?: number;
  /** The CV files that won't delete (a disk error). */
  stuck?: Set<string>;
  /** Applications whose purge transaction fails. */
  failOn?: Set<string>;
  /** Files in the CV folder that no fake row may point at, with their last write. */
  extraFiles?: { name: string; modifiedAt: Date }[];
  beforeLock?: (id: string) => void;
  /** Lists that can't be read (the database down for that query). */
  failingReads?: Set<'pendingCvDeletes' | 'dueIds' | 'cvUrlsInUse'>;
  /** What the rows point at, when not their own links (a database restored behind the files). */
  inUse?: Set<string>;
}

function makeJob(apps: FakeApp[], opts: Options = {}) {
  const byId = new Map(apps.map((a) => [a.id, a]));
  const disk = new Map<string, Date>();
  for (const a of apps) if (a.cvUrl) disk.set(a.cvUrl, new Date('2027-01-01T00:00:00Z'));
  for (const f of opts.extraFiles ?? []) disk.set(`/files/recruitment-cvs/${f.name}`, f.modifiedAt);
  let inTx = false;
  const transactions: string[] = [];
  const entries: { id: string; label: string; after: unknown; actor: unknown }[] = [];
  const resolved: string[] = [];
  const needTx = () => {
    if (!inTx) throw new Error('outside a transaction');
  };

  const retention = {
    // What the SQL does: Rejected / Withdrawn, not deleted, decided before the bound.
    dueIds: jest.fn((before: Date) =>
      Promise.resolve(
        apps
          .filter(
            (a) =>
              (a.stage === ApplicationStage.REJECTED || a.stage === ApplicationStage.WITHDRAWN) &&
              !a.deletedAt &&
              a.decidedAt !== null &&
              a.decidedAt < before,
          )
          .map((a) => a.id),
      ),
    ),
    candidate: jest.fn((id: string) => {
      needTx();
      const a = byId.get(id);
      return Promise.resolve(a ? { ...a } : null);
    }),
    pendingCvDeletes: jest.fn(() =>
      Promise.resolve(apps.filter((a) => a.cvPendingDelete && a.cvUrl).map((a) => ({ id: a.id, cvUrl: a.cvUrl! }))),
    ),
    cvUrlsInUse: jest.fn(() => Promise.resolve(opts.inUse ?? new Set(apps.flatMap((a) => (a.cvUrl ? [a.cvUrl] : []))))),
  };
  for (const read of opts.failingReads ?? []) {
    (retention[read] as jest.Mock).mockImplementation(() => Promise.reject(new Error(`connection lost reading ${read}`)));
  }
  const applications = {
    jobIdOf: jest.fn((id: string) => Promise.resolve(byId.get(id)?.jobId ?? null)),
    lockJobShared: jest.fn(() => {
      needTx();
      return Promise.resolve();
    }),
    lock: jest.fn((ids: string[]) => {
      needTx();
      ids.forEach((id) => opts.beforeLock?.(id));
      return Promise.resolve();
    }),
    purge: jest.fn((id: string, data: { at: Date; reason: string; hasCv: boolean }) => {
      needTx();
      if (opts.failOn?.has(id)) return Promise.reject(new Error('db down while clearing "Nour Hassan"'));
      Object.assign(byId.get(id)!, {
        fullName: null,
        deletedAt: data.at,
        deletionReason: data.reason,
        cvPendingDelete: data.hasCv,
      });
      return Promise.resolve();
    }),
    clearCv: jest.fn((id: string) => {
      needTx();
      Object.assign(byId.get(id)!, { cvUrl: null, cvPendingDelete: false });
      return Promise.resolve();
    }),
  };
  const settings = {
    getValues: jest.fn(() => Promise.resolve({ 'recruitment.retention.months': opts.months ?? 6 })),
  };
  const audit = {
    record: jest.fn((e: { entity: { id: string; label: string }; after: unknown; actor: unknown }) => {
      needTx();
      entries.push({ id: e.entity.id, label: e.entity.label, after: e.after, actor: e.actor });
      return Promise.resolve();
    }),
  };
  const notifications = {
    resolve: jest.fn((input: { dedupeKey: string }) => {
      needTx();
      resolved.push(input.dedupeKey);
      return Promise.resolve({ resolved: 0 });
    }),
  };
  const files = {
    discard: jest.fn((url: string) => {
      if (opts.stuck?.has(url)) return Promise.reject(new Error(`EACCES: could not delete ${url}`));
      if (!url.startsWith('/files/recruitment-cvs/')) return Promise.resolve('not-ours' as const);
      disk.delete(url);
      return Promise.resolve('deleted' as const);
    }),
    listWithTimes: jest.fn(() =>
      Promise.resolve(
        [...disk].map(([url, modifiedAt]) => ({ name: url.split('/').pop()!, url, modifiedAt })),
      ),
    ),
  };
  const afterCommit = {
    inTransaction: jest.fn(async (fn: () => Promise<unknown>) => {
      transactions.push('tx');
      const saved = apps.map((a) => ({ ...a }));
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
  const job = new ApplicationsPurgeJob(
    retention as unknown as RetentionRepository,
    applications as unknown as ApplicationsRepository,
    settings as unknown as SettingsService,
    audit as unknown as AuditService,
    notifications as unknown as NotificationsService,
    files as unknown as FileStorageService,
    new CvFileRemover(
      files as unknown as FileStorageService,
      applications as unknown as ApplicationsRepository,
      afterCommit as unknown as AfterCommit,
    ),
    afterCommit as unknown as AfterCommit,
  );
  /** Runs it at `iso` (UTC): 03:15 Cairo is 01:15 UTC in winter, 00:15 UTC in summer. */
  const runAt = (iso: string) => {
    jest.spyOn(job, 'now').mockReturnValue(new Date(iso));
    return job.run();
  };
  return { job, runAt, byId, disk, entries, resolved, transactions, applications, files };
}

describe('recruitment.applications.purge', () => {
  it('E37 / S29 — rejected 5 Feb 2027, N 6: kept by the 4 Aug run, purged by the 03:15 run on 5 Aug — one transaction, cleared, one System entry by reference, CV gone after the commit', async () => {
    const a = app();
    const { runAt, byId, disk, entries, resolved, transactions } = makeJob([a]);

    // 4 Aug 2027 03:15 Cairo (summer, UTC+3) = 00:15 UTC.
    expect(await runAt('2027-08-04T00:15:00Z')).toEqual({ summary: expect.stringContaining('purged 0') });
    expect(byId.get(a.id)!.deletedAt).toBeNull();

    const report = await runAt('2027-08-05T00:15:00Z');
    const row = byId.get(a.id)!;
    expect(row).toMatchObject({
      fullName: null,
      deletionReason: ApplicationDeletionReason.RETENTION_RULE,
      cvUrl: null,
      cvPendingDelete: false,
    });
    expect(row.deletedAt?.toISOString()).toBe('2027-08-05T00:15:00.000Z');
    expect(disk.has(a.cvUrl!)).toBe(false);
    expect(transactions.length).toBeGreaterThanOrEqual(2); // the purge, then the link cleared
    expect(entries).toEqual([
      {
        id: a.id,
        label: a.reference,
        after: { deleted: true, deletionReason: ApplicationDeletionReason.RETENTION_RULE },
        actor: null,
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain('Nour');
    expect(resolved).toEqual([notificationDedupeKey('recruitment.application.received', a.id)]);
    expect(report.summary).toBe('purged 1; CV files deleted 1; CV deletions retried 0; orphan files deleted 0; failed 0');
  });

  it('E38 / G-14 — rejected 31 Aug 2027 (Cairo): kept on 28 Feb 2028, purged by the 03:15 run on 29 Feb 2028', async () => {
    // 31 Aug 2027 23:30 Cairo (UTC+3) is still 31 Aug on the school's calendar.
    const a = app({ decidedAt: new Date('2027-08-31T20:30:00Z') });
    const { runAt, byId } = makeJob([a]);
    await runAt('2028-02-28T01:15:00Z'); // 28 Feb 03:15 Cairo (winter, UTC+2)
    expect(byId.get(a.id)!.deletedAt).toBeNull();
    await runAt('2028-02-29T01:15:00Z');
    expect(byId.get(a.id)!.deletedAt).not.toBeNull();
  });

  it('S29 — withdrawn 6 Feb: untouched by the 5 Aug run, purged on 6 Aug', async () => {
    const rejected = app();
    const withdrawn = app({ stage: ApplicationStage.WITHDRAWN, decidedAt: new Date('2027-02-06T08:00:00Z') });
    const { runAt, byId } = makeJob([rejected, withdrawn]);
    await runAt('2027-08-05T00:15:00Z');
    expect(byId.get(rejected.id)!.deletedAt).not.toBeNull();
    expect(byId.get(withdrawn.id)!.deletedAt).toBeNull();
    await runAt('2027-08-06T00:15:00Z');
    expect(byId.get(withdrawn.id)!.deletedAt).not.toBeNull();
  });

  it('summer time — on the night Egypt goes back (last Thursday of October), 03:15 Cairo is 01:15 UTC: still the right school day', async () => {
    // Decided 29 Apr 2027 (UTC+2), due 29 Oct 2027 (UTC+2 again after 28 Oct).
    const a = app({ decidedAt: new Date('2027-04-29T09:00:00Z') });
    const { runAt, byId } = makeJob([a]);
    await runAt('2027-10-28T00:15:00Z'); // 28 Oct 03:15 Cairo (still summer)
    expect(byId.get(a.id)!.deletedAt).toBeNull();
    await runAt('2027-10-29T01:15:00Z'); // 29 Oct 03:15 Cairo (winter)
    expect(byId.get(a.id)!.deletedAt).not.toBeNull();
  });

  it('summer time — decided at 01:30 Cairo on the day summer time starts (the clocks skip 00:00–01:00) counts as that school day', async () => {
    // 30 Apr 2027: the clocks jump 00:00 → 01:00. 01:30 Cairo (UTC+3) = 29 Apr 22:30 UTC.
    const a = app({ decidedAt: new Date('2027-04-29T22:30:00Z') });
    const { runAt, byId } = makeJob([a]);
    await runAt('2027-10-29T01:15:00Z'); // 29 Oct: not yet (due 30 Oct)
    expect(byId.get(a.id)!.deletedAt).toBeNull();
    await runAt('2027-10-30T01:15:00Z');
    expect(byId.get(a.id)!.deletedAt).not.toBeNull();
  });

  it('E41 / S30 — hired (linked or not) and in progress (on a closed job too), however old: never touched', async () => {
    const apps = [
      app({ stage: ApplicationStage.HIRED, decidedAt: new Date('2027-02-10T08:00:00Z') }),
      app({ stage: ApplicationStage.HIRED, decidedAt: new Date('2027-01-15T08:00:00Z') }),
      app({ stage: ApplicationStage.NEW, decidedAt: null }),
      app({ stage: ApplicationStage.SHORTLISTED, decidedAt: null }),
      app({ stage: ApplicationStage.INTERVIEW, decidedAt: null }),
      app({ stage: ApplicationStage.OFFER, decidedAt: null }),
    ];
    const { runAt, byId, entries, disk } = makeJob(apps);
    await runAt('2027-09-01T00:15:00Z');
    for (const a of apps) expect(byId.get(a.id)!.deletedAt).toBeNull();
    expect(entries).toEqual([]);
    expect(disk.size).toBe(apps.length);
  });

  it('E39 / G-8 — reopened between the query and the lock: re-checked under the lock, not purged', async () => {
    const a = app();
    const { runAt, byId, entries } = makeJob([a], {
      beforeLock: (id) => Object.assign(byId.get(id)!, { stage: ApplicationStage.SHORTLISTED, decidedAt: null }),
    });
    await runAt('2027-08-05T00:15:00Z');
    expect(byId.get(a.id)!.deletedAt).toBeNull();
    expect(entries).toEqual([]);
  });

  it('idempotent — a second run the same night (or any later night) purges nothing more', async () => {
    const a = app();
    const { runAt, entries } = makeJob([a]);
    await runAt('2027-08-05T00:15:00Z');
    expect((await runAt('2027-08-05T00:45:00Z')).summary).toContain('purged 0');
    expect((await runAt('2027-08-06T00:15:00Z')).summary).toContain('purged 0');
    expect(entries).toHaveLength(1);
  });

  it('catches up after missed nights: the 9 Aug run purges what was due on 5, 6 and 7 Aug', async () => {
    const apps = [5, 6, 7].map((d) => app({ decidedAt: new Date(`2027-02-0${d}T08:00:00Z`) }));
    const { runAt, byId } = makeJob(apps);
    expect((await runAt('2027-08-09T00:15:00Z')).summary).toContain('purged 3');
    for (const a of apps) expect(byId.get(a.id)!.deletedAt).not.toBeNull();
  });

  it('E40 / S18 — retention 6 → 3: the next night purges everything now past 3 months', async () => {
    const a = app();
    await makeJob([a], { months: 6 }).runAt('2027-05-05T00:15:00Z');
    expect(a.deletedAt).toBeNull();
    const { runAt, byId } = makeJob([a], { months: 3 });
    await runAt('2027-05-05T00:15:00Z');
    expect(byId.get(a.id)!.deletedAt).not.toBeNull();
  });

  it('one application failing rolls back alone: the others are purged, the run fails naming its id first, with the counts, and no value it saw', async () => {
    const [a, b, c] = [app(), app(), app()];
    const { runAt, byId } = makeJob([a, b, c], { failOn: new Set([b.id]) });
    const run = runAt('2027-08-05T00:15:00Z');
    await expect(run).rejects.toBeInstanceOf(JobRunFailedError);
    const error = (await run.catch((e: JobRunFailedError) => e)) as JobRunFailedError;
    expect(error.message.split('\n')[0]).toBe(`Retention purge failed for 1 item(s): application ${b.id}`);
    expect(error.summary).toBe('purged 2; CV files deleted 2; CV deletions retried 0; orphan files deleted 0; failed 1');
    expect(error.message).not.toContain('Nour');
    expect(byId.get(a.id)!.deletedAt).not.toBeNull();
    expect(byId.get(b.id)!).toMatchObject({ deletedAt: null, fullName: 'Nour Hassan' });
    expect(byId.get(c.id)!.deletedAt).not.toBeNull();
  });

  it('E42 / S19 — the CV won’t delete: the record is cleared and the file marked; the run fails (reported once); the next night retries it and clears the link', async () => {
    const a = app();
    const stuck = new Set([a.cvUrl!]);
    const { runAt, byId, disk, entries } = makeJob([a], { stuck });

    const first = (await runAt('2027-08-05T00:15:00Z').catch((e: JobRunFailedError) => e)) as JobRunFailedError;
    expect(first).toBeInstanceOf(JobRunFailedError);
    expect(first.message.split('\n')[0]).toBe(`Retention purge failed for 1 item(s): cv ${a.id}`);
    expect(first.summary).toContain('purged 1; CV files deleted 0');
    expect(byId.get(a.id)!).toMatchObject({ fullName: null, cvPendingDelete: true, cvUrl: a.cvUrl });
    expect(disk.has(a.cvUrl!)).toBe(true);

    // Still stuck the next night: reported again (once), nothing else purged twice.
    await expect(runAt('2027-08-06T00:15:00Z')).rejects.toBeInstanceOf(JobRunFailedError);
    expect(entries).toHaveLength(1);

    // The disk is fixed: the night after deletes it and clears the link.
    stuck.clear();
    const report = await runAt('2027-08-07T00:15:00Z');
    expect(report.summary).toBe('purged 0; CV files deleted 0; CV deletions retried 1; orphan files deleted 0; failed 0');
    expect(byId.get(a.id)!).toMatchObject({ cvUrl: null, cvPendingDelete: false });
    expect(disk.has(a.cvUrl!)).toBe(false);
    expect(entries).toHaveLength(1);
  });

  it('a CV left marked by Delete now is retried the same way', async () => {
    const a = app({ deletedAt: new Date('2027-03-01T08:00:00Z'), fullName: null, cvPendingDelete: true });
    const { runAt, byId, disk } = makeJob([a]);
    expect((await runAt('2027-03-02T01:15:00Z')).summary).toContain('CV deletions retried 1');
    expect(byId.get(a.id)!).toMatchObject({ cvUrl: null, cvPendingDelete: false });
    expect(disk.size).toBe(0);
  });

  it('the orphan sweep: an old file no row points at is deleted and counted; a fresh orphan and a referenced file are kept', async () => {
    const now = new Date('2027-08-05T00:15:00Z');
    const live = app({ stage: ApplicationStage.NEW, decidedAt: null });
    const { runAt, disk } = makeJob([live], {
      extraFiles: [
        { name: 'old-orphan.pdf', modifiedAt: new Date(now.getTime() - ORPHAN_CV_GRACE_MS - 1) },
        { name: 'fresh-orphan.docx', modifiedAt: new Date(now.getTime() - 60_000) },
      ],
    });
    const report = await runAt(now.toISOString());
    expect(report.summary).toContain('orphan files deleted 1');
    expect(disk.has('/files/recruitment-cvs/old-orphan.pdf')).toBe(false);
    expect(disk.has('/files/recruitment-cvs/fresh-orphan.docx')).toBe(true);
    expect(disk.has(live.cvUrl!)).toBe(true);
  });

  it('an orphan that won’t delete fails the run with its name, and the rest of the sweep goes on', async () => {
    const now = new Date('2027-08-05T00:15:00Z');
    const old = new Date(now.getTime() - 2 * ORPHAN_CV_GRACE_MS);
    // Twenty live applications: the folder is big enough for the valve to allow two orphans.
    const live = Array.from({ length: 20 }, () => app({ stage: ApplicationStage.NEW, decidedAt: null }));
    const { runAt, disk } = makeJob(live, {
      extraFiles: [
        { name: 'a.pdf', modifiedAt: old },
        { name: 'b.pdf', modifiedAt: old },
      ],
      stuck: new Set(['/files/recruitment-cvs/a.pdf']),
    });
    const error = (await runAt(now.toISOString()).catch((e: JobRunFailedError) => e)) as JobRunFailedError;
    expect(error.message.split('\n')[0]).toBe('Retention purge failed for 1 item(s): orphan a.pdf');
    expect(error.summary).toContain('orphan files deleted 1');
    expect(disk.has('/files/recruitment-cvs/b.pdf')).toBe(false);
  });

  describe('the orphan sweep’s safety valve', () => {
    const now = new Date('2027-08-05T00:15:00Z');
    const old = new Date(now.getTime() - 2 * ORPHAN_CV_GRACE_MS);
    const orphans = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `orphan-${i}.pdf`, modifiedAt: old }));

    it('no row points at any stored file (a database restored behind the uploads, the wrong DATABASE_URL): nothing deleted, the run fails with the counts', async () => {
      const live = Array.from({ length: 30 }, () => app({ stage: ApplicationStage.NEW, decidedAt: null }));
      // Every CV looks orphaned: the rows the database has point elsewhere.
      const { runAt, disk } = makeJob(live, { inUse: new Set(['/files/recruitment-cvs/elsewhere.pdf']) });
      for (const a of live) disk.set(a.cvUrl!, old);
      const error = (await runAt(now.toISOString()).catch((e: JobRunFailedError) => e)) as JobRunFailedError;
      expect(error).toBeInstanceOf(JobRunFailedError);
      expect(error.message.split('\n')[0]).toBe(
        'Retention purge failed for 1 item(s): orphan sweep skipped: no application points at any of the 30 stored file(s)',
      );
      expect(error.summary).toBe(
        'purged 0; CV files deleted 0; CV deletions retried 0; orphan files deleted 0; failed 1; orphan sweep skipped (30 held)',
      );
      expect(disk.size).toBe(30);
    });

    it('more than 10% of the folder: nothing deleted (3 orphans among 20 files; the limit is 2)', async () => {
      const live = Array.from({ length: 17 }, () => app({ stage: ApplicationStage.NEW, decidedAt: null }));
      const { runAt, disk } = makeJob(live, { extraFiles: orphans(3) });
      const error = (await runAt(now.toISOString()).catch((e: JobRunFailedError) => e)) as JobRunFailedError;
      expect(error.message.split('\n')[0]).toBe(
        'Retention purge failed for 1 item(s): orphan sweep skipped: 3 of 20 file(s) to delete, over the limit of 2',
      );
      expect(disk.size).toBe(20);
    });

    it('more than 50 files, even in a big folder: nothing deleted; exactly 50 go', async () => {
      const live = Array.from({ length: 1000 }, () => app({ stage: ApplicationStage.NEW, decidedAt: null }));
      const over = makeJob(live, { extraFiles: orphans(51) });
      const error = (await over.runAt(now.toISOString()).catch((e: JobRunFailedError) => e)) as JobRunFailedError;
      expect(error.message).toContain('51 of 1051 file(s) to delete, over the limit of 50');
      expect(over.disk.size).toBe(1051);

      const at = makeJob(live, { extraFiles: orphans(50) });
      expect((await at.runAt(now.toISOString())).summary).toContain('orphan files deleted 50');
    });

    it('a small folder may still lose its one leftover file (at least 1 allowed)', async () => {
      const live = [app({ stage: ApplicationStage.NEW, decidedAt: null })];
      const { runAt, disk } = makeJob(live, { extraFiles: orphans(1) });
      expect((await runAt(now.toISOString())).summary).toContain('orphan files deleted 1');
      expect(disk.size).toBe(1);
    });
  });

  it('a CV link that isn’t a stored file’s address: never cleared silently — the record stays marked and the run reports it', async () => {
    const a = app({ cvUrl: 'https://elsewhere.example/cv.pdf' });
    const { runAt, byId } = makeJob([a]);
    const error = (await runAt('2027-08-05T00:15:00Z').catch((e: JobRunFailedError) => e)) as JobRunFailedError;
    expect(error.message.split('\n')[0]).toBe(`Retention purge failed for 1 item(s): cv ${a.id}`);
    expect(error.message).toContain('CvNotOursError');
    expect(error.message).not.toContain('elsewhere.example');
    expect(byId.get(a.id)!).toMatchObject({ fullName: null, cvPendingDelete: true, cvUrl: 'https://elsewhere.example/cv.pdf' });
    // The next night: retried, still not ours, still marked.
    await expect(runAt('2027-08-06T00:15:00Z')).rejects.toBeInstanceOf(JobRunFailedError);
    expect(byId.get(a.id)!.cvPendingDelete).toBe(true);
  });

  it('one step’s list can’t be read: recorded as failed, the other steps still run', async () => {
    const due = app();
    const marked = app({ deletedAt: new Date('2027-03-01T08:00:00Z'), fullName: null, cvPendingDelete: true });
    const failing = makeJob([due, marked], { failingReads: new Set(['pendingCvDeletes']) });
    const first = (await failing.runAt('2027-08-05T00:15:00Z').catch((e: JobRunFailedError) => e)) as JobRunFailedError;
    expect(first.message.split('\n')[0]).toBe('Retention purge failed for 1 item(s): cv retry');
    expect(first.summary).toContain('purged 1');
    expect(failing.byId.get(due.id)!.deletedAt).not.toBeNull();

    const noDue = makeJob([app()], { failingReads: new Set(['dueIds', 'cvUrlsInUse']) });
    const second = (await noDue.runAt('2027-08-05T00:15:00Z').catch((e: JobRunFailedError) => e)) as JobRunFailedError;
    expect(second.message.split('\n')[0]).toBe('Retention purge failed for 2 item(s): purge, orphan sweep');
  });
});

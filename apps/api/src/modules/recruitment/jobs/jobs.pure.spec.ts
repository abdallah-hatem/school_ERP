import { ErrorCode, JobStatus, PermissionScope } from '@school-erp/shared';
import {
  acceptingOn,
  archiveRefusal,
  deadlineClosedAt,
  deadlineRefusal,
  dueForDeadlineClose,
  effectiveClosedAt,
  endOfSchoolDay,
  intersectScopes,
  jobActionOutcome,
  jobAuditLabel,
  jobInScope,
  jobStageIds,
  resolveOtherStages,
  sameIds,
  nextDay,
  openingsFilled,
  publishProblems,
  questionsChange,
  startOfSchoolDay,
  textMark,
  toJobScope,
  type StoredQuestion,
} from './jobs.pure';

/*
 * Job posts' pure rules (plan T2). Tests are named after the plan's edge cases (E…), the spec's gaps
 * (G-…) and the blind scenarios (S…, docs/specs/2026-12-03-recruitment-scenarios.md). Instants are
 * written in UTC with their Cairo time beside them: UTC+2 in winter, UTC+3 in summer time (30 Apr –
 * 28 Oct 2027).
 */

const at = (iso: string) => new Date(iso);
const open = (deadline: string | null) => ({ status: JobStatus.OPEN, deadline });

describe('the school clock', () => {
  it('nextDay crosses months and years', () => {
    expect(nextDay('2027-01-31')).toBe('2027-02-01');
    expect(nextDay('2027-12-31')).toBe('2028-01-01');
    expect(nextDay('2028-02-28')).toBe('2028-02-29');
  });

  it('a winter day starts at 22:00 UTC the day before and ends at 21:59:59.999 UTC', () => {
    expect(startOfSchoolDay('2027-01-14').toISOString()).toBe('2027-01-13T22:00:00.000Z');
    expect(endOfSchoolDay('2027-01-14').toISOString()).toBe('2027-01-14T21:59:59.999Z');
  });

  it('a summer-time day ends at 20:59:59.999 UTC (23:59:59.999 Cairo, UTC+3)', () => {
    expect(endOfSchoolDay('2027-06-30').toISOString()).toBe('2027-06-30T20:59:59.999Z');
  });

  it('the day summer time starts (midnight skipped) and the day it ends (an hour repeated)', () => {
    // 30 Apr 2027: 00:00 Cairo becomes 01:00 — the day starts at 22:00 UTC on 29 Apr.
    expect(startOfSchoolDay('2027-04-30').toISOString()).toBe('2027-04-29T22:00:00.000Z');
    expect(endOfSchoolDay('2027-04-29').toISOString()).toBe('2027-04-29T21:59:59.999Z');
    // 28 Oct 2027: 24:00 summer time is 23:00 winter time — the day lasts 25 hours.
    expect(endOfSchoolDay('2027-10-28').toISOString()).toBe('2027-10-28T21:59:59.999Z');
    expect(startOfSchoolDay('2027-10-28').toISOString()).toBe('2027-10-27T21:00:00.000Z');
  });
});

describe('acceptingOn (F5, edge case 1)', () => {
  it('E15 — deadline day 23:59:58 Cairo accepted; 00:00:01 the next day refused (winter)', () => {
    expect(acceptingOn(open('2027-01-14'), at('2027-01-14T21:59:58Z'))).toBe(true);
    expect(acceptingOn(open('2027-01-14'), at('2027-01-14T21:59:59.999Z'))).toBe(true);
    expect(acceptingOn(open('2027-01-14'), at('2027-01-14T22:00:01Z'))).toBe(false);
  });

  it('S2 — deadline_is_last_day_2359_accepted_0001_refused (summer time: 23:59 is 20:59 UTC, 00:01 is 21:01 UTC)', () => {
    expect(acceptingOn(open('2027-06-30'), at('2027-06-30T20:59:00Z'))).toBe(true);
    // Still 30 Jun in UTC — a UTC date would wrongly accept it.
    expect(acceptingOn(open('2027-06-30'), at('2027-06-30T21:01:00Z'))).toBe(false);
  });

  it('no deadline: open until closed by hand; Draft, Closed and Archived never accept', () => {
    expect(acceptingOn(open(null), at('2040-01-01T00:00:00Z'))).toBe(true);
    for (const status of [JobStatus.DRAFT, JobStatus.CLOSED, JobStatus.ARCHIVED]) {
      expect(acceptingOn({ status, deadline: null }, at('2027-01-01T10:00:00Z'))).toBe(false);
    }
  });

  it('time walk — Sun 31 Jan 2027 (last day of the month) accepts all day; Mon 1 Feb 00:00:01 refuses', () => {
    expect(acceptingOn(open('2027-01-31'), at('2027-01-31T21:59:59Z'))).toBe(true);
    expect(acceptingOn(open('2027-01-31'), at('2027-01-31T22:00:01Z'))).toBe(false);
  });
});

describe('closed at (G-11)', () => {
  it('E12 — a deadline close is closed at the deadline day’s end, 23:59:59.999 Cairo', () => {
    expect(deadlineClosedAt('2027-01-14').toISOString()).toBe('2027-01-14T21:59:59.999Z');
  });

  it('G-11 — an Open job past its deadline reports that closed-at from midnight, before the nightly close', () => {
    const job = { status: JobStatus.OPEN, deadline: '2027-01-14', closedAt: null };
    expect(effectiveClosedAt(job, at('2027-01-14T21:59:59Z'))).toBeNull();
    expect(effectiveClosedAt(job, at('2027-01-14T22:00:00.400Z'))?.toISOString()).toBe(
      '2027-01-14T21:59:59.999Z',
    );
  });

  it('a closed or archived job reports its stored closed-at; a draft none', () => {
    const closedAt = at('2027-07-01T09:00:00Z');
    expect(
      effectiveClosedAt(
        { status: JobStatus.CLOSED, deadline: null, closedAt },
        at('2027-07-15T00:00:00Z'),
      ),
    ).toBe(closedAt);
    expect(
      effectiveClosedAt(
        { status: JobStatus.ARCHIVED, deadline: null, closedAt },
        at('2027-07-15T00:00:00Z'),
      ),
    ).toBe(closedAt);
    expect(
      effectiveClosedAt(
        { status: JobStatus.DRAFT, deadline: '2020-01-01', closedAt: null },
        at('2027-07-15T00:00:00Z'),
      ),
    ).toBeNull();
  });

  it('E13 — due for the nightly close when the deadline was yesterday or earlier; E14 — a job closed by hand isn’t', () => {
    expect(dueForDeadlineClose(open('2027-01-14'), '2027-01-15')).toBe(true);
    expect(dueForDeadlineClose(open('2027-01-14'), '2027-01-16')).toBe(true);
    expect(dueForDeadlineClose(open('2027-01-14'), '2027-01-14')).toBe(false);
    expect(dueForDeadlineClose(open(null), '2027-01-16')).toBe(false);
    expect(
      dueForDeadlineClose({ status: JobStatus.CLOSED, deadline: '2027-01-14' }, '2027-01-15'),
    ).toBe(false);
  });
});

describe('status actions (spec → Status)', () => {
  const S = JobStatus;
  it('E3 — publish twice / close twice / reopen twice: the second is a no-op', () => {
    expect(jobActionOutcome(S.OPEN, 'publish')).toEqual({ kind: 'noop' });
    expect(jobActionOutcome(S.CLOSED, 'close')).toEqual({ kind: 'noop' });
    expect(jobActionOutcome(S.OPEN, 'reopen')).toEqual({ kind: 'noop' });
    expect(jobActionOutcome(S.ARCHIVED, 'archive')).toEqual({ kind: 'noop' });
  });

  it('the allowed moves apply', () => {
    expect(jobActionOutcome(S.DRAFT, 'publish').kind).toBe('apply');
    expect(jobActionOutcome(S.OPEN, 'close').kind).toBe('apply');
    expect(jobActionOutcome(S.CLOSED, 'reopen').kind).toBe('apply');
    expect(jobActionOutcome(S.CLOSED, 'archive').kind).toBe('apply');
    expect(jobActionOutcome(S.DRAFT, 'delete').kind).toBe('apply');
    for (const s of [S.DRAFT, S.OPEN, S.CLOSED])
      expect(jobActionOutcome(s, 'edit').kind).toBe('apply');
  });

  it('E7 — edit or reopen (or publish, close) an archived job: JOB_ARCHIVED', () => {
    for (const action of ['edit', 'reopen', 'publish', 'close'] as const) {
      expect(jobActionOutcome(S.ARCHIVED, action)).toEqual({
        kind: 'refuse',
        code: ErrorCode.JOB_ARCHIVED,
      });
    }
  });

  it('E8 — delete an Open or a Closed (or Archived) job: JOB_NOT_DRAFT', () => {
    for (const s of [S.OPEN, S.CLOSED, S.ARCHIVED]) {
      expect(jobActionOutcome(s, 'delete')).toEqual({
        kind: 'refuse',
        code: ErrorCode.JOB_NOT_DRAFT,
      });
    }
  });

  it('a stale action (the screen showed another status) is JOB_STATUS_CHANGED', () => {
    const stale = { kind: 'refuse', code: ErrorCode.JOB_STATUS_CHANGED };
    expect(jobActionOutcome(S.CLOSED, 'publish')).toEqual(stale);
    expect(jobActionOutcome(S.DRAFT, 'close')).toEqual(stale);
    expect(jobActionOutcome(S.DRAFT, 'reopen')).toEqual(stale);
    expect(jobActionOutcome(S.DRAFT, 'archive')).toEqual(stale);
    expect(jobActionOutcome(S.OPEN, 'archive')).toEqual(stale);
  });
});

describe('publish checks (F1)', () => {
  const complete = {
    titleEn: 'Maths teacher',
    titleAr: 'مدرس رياضيات',
    departmentId: '11111111-1111-4111-8111-111111111111',
    employmentType: 'FULL_TIME',
    openings: 1,
    descriptionEn: 'Teach maths.',
    descriptionAr: null,
  };

  it('a complete job with a description in one language is publishable', () => {
    expect(publishProblems(complete)).toEqual([]);
    expect(publishProblems({ ...complete, descriptionEn: null, descriptionAr: 'تدريس' })).toEqual(
      [],
    );
  });

  it('E2 — no description in either language: both description fields named', () => {
    const lines = publishProblems({ ...complete, descriptionEn: null });
    expect(lines.map((l) => l.split(':')[0])).toEqual(['descriptionEn', 'descriptionAr']);
  });

  it('S1 — job_publish_validates_fields_and_deadline: the missing Arabic title and description are named', () => {
    const fields = publishProblems({ ...complete, titleAr: '', descriptionEn: null }).map(
      (l) => l.split(':')[0],
    );
    expect(fields).toEqual(expect.arrayContaining(['titleAr', 'descriptionEn', 'descriptionAr']));
    expect(fields).not.toContain('titleEn');
  });

  it('E1 — a deadline before today is JOB_DEADLINE_PASSED; today and none are fine', () => {
    expect(deadlineRefusal('2027-01-10', '2027-01-11')).toBe(ErrorCode.JOB_DEADLINE_PASSED);
    expect(deadlineRefusal('2027-01-11', '2027-01-11')).toBeNull();
    expect(deadlineRefusal(null, '2027-01-11')).toBeNull();
  });

  it('E4 — reopening with the old passed deadline is refused; a new one ≥ today or none passes', () => {
    expect(deadlineRefusal('2027-06-30', '2027-07-05')).toBe(ErrorCode.JOB_DEADLINE_PASSED);
    expect(deadlineRefusal('2027-07-31', '2027-07-05')).toBeNull();
  });
});

describe('questions (spec → Job question)', () => {
  const stored: StoredQuestion[] = [
    {
      id: 'q1',
      labelEn: 'Years teaching?',
      labelAr: 'سنوات التدريس؟',
      type: 'SHORT_TEXT',
      required: true,
    },
    {
      id: 'q2',
      labelEn: 'Can you start in Feb?',
      labelAr: 'هل تبدأ في فبراير؟',
      type: 'YES_NO',
      required: false,
    },
  ];
  const same = () => stored.map((q) => ({ ...q }));

  it('unchanged: none', () => {
    expect(questionsChange(stored, same())).toBe('none');
  });

  it('E9 — a label fix is only "labels"', () => {
    const sent = same();
    sent[0].labelEn = 'Years of teaching?';
    expect(questionsChange(stored, sent)).toBe('labels');
  });

  it('E9 — adding, removing, reordering, retyping or making required is "structure"', () => {
    expect(
      questionsChange(stored, [
        ...same(),
        { labelEn: 'x', labelAr: 'س', type: 'LONG_TEXT', required: false },
      ]),
    ).toBe('structure');
    expect(questionsChange(stored, same().slice(0, 1))).toBe('structure');
    expect(questionsChange(stored, same().reverse())).toBe('structure');
    const retyped = same();
    retyped[0].type = 'LONG_TEXT';
    expect(questionsChange(stored, retyped)).toBe('structure');
    const required = same();
    required[1].required = true;
    expect(questionsChange(stored, required)).toBe('structure');
  });

  it('S6 — copy_archived_job_and_question_lock: a 4th question and "make required" are structure, the typo fix is labels', () => {
    const fourth = [
      ...same(),
      { labelEn: 'Fourth', labelAr: 'رابع', type: 'SHORT_TEXT' as const, required: false },
    ];
    expect(questionsChange(stored, fourth)).toBe('structure');
    const typo = same();
    typo[0].labelAr = 'عدد سنوات التدريس؟';
    expect(questionsChange(stored, typo)).toBe('labels');
  });

  it('E21 — an id from another job (or a repeated id) is "unknown"', () => {
    expect(questionsChange(stored, [{ ...same()[0], id: 'other-job-q' }, same()[1]])).toBe(
      'unknown',
    );
    expect(questionsChange(stored, [same()[0], same()[0]])).toBe('unknown');
  });
});

describe('archive and openings', () => {
  it('E5 — archive with 2 in Interview: JOB_HAS_OPEN_APPLICATIONS count 2', () => {
    expect(archiveRefusal({ inProgress: 2, hiredWithoutEmployee: 0 })).toEqual({
      code: ErrorCode.JOB_HAS_OPEN_APPLICATIONS,
      count: 2,
    });
  });

  it('E6 — then a hire without an employee record: JOB_HAS_HIRES_WITHOUT_EMPLOYEE count 1; all decided and linked: allowed', () => {
    expect(archiveRefusal({ inProgress: 0, hiredWithoutEmployee: 1 })).toEqual({
      code: ErrorCode.JOB_HAS_HIRES_WITHOUT_EMPLOYEE,
      count: 1,
    });
    expect(archiveRefusal({ inProgress: 0, hiredWithoutEmployee: 0 })).toBeNull();
  });

  it('S5 — archive_refused_while_applications_in_progress: in-progress is checked before hires', () => {
    expect(archiveRefusal({ inProgress: 4, hiredWithoutEmployee: 1 })?.code).toBe(
      ErrorCode.JOB_HAS_OPEN_APPLICATIONS,
    );
  });

  it('edge case 28 — openings 2, hired 2: filled; hiring a third still allowed (nothing automatic)', () => {
    expect(openingsFilled(1, 2)).toBe(false);
    expect(openingsFilled(2, 2)).toBe(true);
    expect(openingsFilled(3, 2)).toBe(true);
  });
});

describe('scope (§2, G-21)', () => {
  const link = { employeeId: 'e-1', stageId: 'primary', stageIds: ['primary', 'kg'] };
  const primary = { id: 'primary', isNoStage: false };
  const kg = { id: 'kg', isNoStage: false };
  const secondary = { id: 'secondary', isNoStage: false };
  const noStage = { id: 'none', isNoStage: true };
  /** A job at `stage`, with `others` as its other stages. */
  const at = (stage: { id: string; isNoStage: boolean } | null, ...others: { id: string; isNoStage: boolean }[]) => ({
    stage,
    otherStages: others.map((s) => ({ stage: s })),
  });

  it('E10 / G-21 — a stage head sees their stages, "also teaches in" included; never a job with no stage', () => {
    const scope = toJobScope({ scope: PermissionScope.OWN_STAGE, ...link });
    expect(jobInScope(scope, at(primary))).toBe(true);
    expect(jobInScope(scope, at(kg))).toBe(true);
    expect(jobInScope(scope, at(secondary))).toBe(false);
    expect(jobInScope(scope, at(null))).toBe(false);
    expect(jobInScope(scope, at({ ...noStage, id: 'primary' }))).toBe(false);
  });

  it('a job\'s other stages (owner, 2026-12-05): main or any other stage of theirs; the "no stage" entry reaches nobody', () => {
    const head = (stageIds: string[]) =>
      toJobScope({ scope: PermissionScope.OWN_STAGE, employeeId: 'e-2', stageId: stageIds[0], stageIds });
    // Secondary main, KG other: KG's head sees it, Primary-only's head doesn't.
    expect(jobInScope(head(['kg']), at(secondary, kg))).toBe(true);
    expect(jobInScope(head(['primary']), at(secondary, kg))).toBe(false);
    // No main stage, other stages only: their heads see it.
    expect(jobInScope(head(['kg']), at(null, kg))).toBe(true);
    expect(jobInScope(head(['primary']), at(null, kg))).toBe(false);
    // The "no stage" entry among the others gives no reach, even with its id in the scope.
    expect(jobInScope(head(['none']), at(secondary, noStage))).toBe(false);
    expect(jobStageIds(at(noStage, kg, noStage, primary))).toEqual(['kg', 'primary']);
  });

  it('S23 — stage_head_sees_only_own_stage: no linked employee (no stages) sees no job', () => {
    expect(
      toJobScope({
        scope: PermissionScope.OWN_STAGE,
        employeeId: null,
        stageId: null,
        stageIds: [],
      }),
    ).toEqual({ kind: 'none' });
  });

  it('all covers every job, the no-stage ones too; own_team, self and not held reach none', () => {
    const all = toJobScope({ scope: PermissionScope.ALL, ...link });
    expect(jobInScope(all, at(null))).toBe(true);
    expect(jobInScope(all, at(noStage))).toBe(true);
    expect(toJobScope({ scope: PermissionScope.OWN_TEAM, ...link })).toEqual({ kind: 'none' });
    expect(toJobScope({ scope: PermissionScope.SELF, ...link })).toEqual({ kind: 'none' });
    expect(toJobScope(null)).toEqual({ kind: 'none' });
  });

  it('a write needs both keys’ reach: the intersection', () => {
    const stages = (ids: string[]) => ({ kind: 'stages' as const, stageIds: ids });
    expect(intersectScopes({ kind: 'all' }, stages(['kg']))).toEqual(stages(['kg']));
    expect(intersectScopes(stages(['kg', 'primary']), stages(['primary']))).toEqual(
      stages(['primary']),
    );
    expect(intersectScopes(stages(['kg']), stages(['primary']))).toEqual({ kind: 'none' });
    expect(intersectScopes({ kind: 'all' }, { kind: 'none' })).toEqual({ kind: 'none' });
  });
});

describe('audit', () => {
  it('long texts are fingerprints, never the text; empty is null', () => {
    const mark = textMark('Teach maths to grade 4.');
    expect(mark).toMatch(/^#[0-9a-f]{12}$/);
    expect(mark).not.toContain('maths');
    expect(textMark('Teach maths to grade 5.')).not.toBe(mark);
    expect(textMark('')).toBeNull();
    expect(textMark(null)).toBeNull();
  });

  it('the label is both titles; a draft without one uses the other, then its public id', () => {
    expect(jobAuditLabel({ titleEn: 'Maths', titleAr: 'رياضيات', publicId: 'ab12cd34' })).toEqual({
      en: 'Maths',
      ar: 'رياضيات',
    });
    expect(jobAuditLabel({ titleEn: 'Maths', titleAr: '', publicId: 'ab12cd34' })).toEqual({
      en: 'Maths',
      ar: 'Maths',
    });
    expect(jobAuditLabel({ titleEn: '', titleAr: '', publicId: 'ab12cd34' })).toEqual({
      en: 'ab12cd34',
      ar: 'ab12cd34',
    });
  });
});

describe('resolveOtherStages (owner, 2026-12-05; the employee rule, §3)', () => {
  const visible = { isActive: true };
  const hidden = { isActive: false };
  const stages = new Map([
    ['kg', visible],
    ['prep', visible],
    ['old', hidden],
  ]);
  const resolve = (mainStageId: string | null, requested: string[] | undefined, current: string[] = []) =>
    resolveOtherStages({ mainStageId, requested, current, stages });

  it('picked ones are kept in the order sent', () => {
    expect(resolve('primary', ['prep', 'kg'])).toEqual({ ok: true, ids: ['prep', 'kg'] });
    expect(resolve(null, ['kg'])).toEqual({ ok: true, ids: ['kg'] });
    expect(resolve('primary', [])).toEqual({ ok: true, ids: [] });
  });

  it('E1 — the main stage among them, or one twice: INVALID_OTHER_STAGES', () => {
    expect(resolve('kg', ['kg'])).toEqual({ ok: false, code: ErrorCode.INVALID_OTHER_STAGES });
    expect(resolve('primary', ['kg', 'kg'])).toEqual({ ok: false, code: ErrorCode.INVALID_OTHER_STAGES });
  });

  it('E2, E3 — an unknown one, or a newly picked hidden one: refused; a hidden one the job had stays', () => {
    expect(resolve('primary', ['nope'])).toEqual({ ok: false, code: ErrorCode.INVALID_OTHER_STAGES });
    expect(resolve('primary', ['old'])).toEqual({ ok: false, code: ErrorCode.INVALID_OTHER_STAGES });
    expect(resolve('primary', ['old', 'kg'], ['old'])).toEqual({ ok: true, ids: ['old', 'kg'] });
  });

  it('E4, E5 — not sent: the current ones stay, less a main stage that just became one of them', () => {
    expect(resolve('primary', undefined, ['kg', 'old'])).toEqual({ ok: true, ids: ['kg', 'old'] });
    expect(resolve('kg', undefined, ['kg', 'old'])).toEqual({ ok: true, ids: ['old'] });
  });

  it('sameIds ignores the order', () => {
    expect(sameIds(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameIds(['a'], ['a', 'b'])).toBe(false);
    expect(sameIds([], [])).toBe(true);
  });
});

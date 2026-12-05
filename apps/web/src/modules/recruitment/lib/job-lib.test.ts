import { JobStatus } from '@school-erp/shared';
import en from '@school-erp/shared/locales/en/recruitment.json';
import { describe, expect, it } from 'vitest';
import { createTranslator, type MessageTree } from '@/shared/lib/i18n';
import { counts, job, listItem, TODAY } from '../test/fixtures';
import { emptyJobForm, formToEdit, jobToForm, publishIssues, serverFieldIssues } from './job-form';
import { blockedReason, daysUntil, deadlineState, jobAbilities, jobErrorText, jobStagesText, plainTextBlocks } from './job-text';

const tr = createTranslator({ recruitment: en } as unknown as MessageTree, 'en');

describe('plainTextBlocks — how the website shows a job’s text', () => {
  it('splits paragraphs on an empty line and groups “- ” lines into one list', () => {
    expect(plainTextBlocks('We are hiring.\nJoin us.\n\n- A degree\n- Two years\nThanks')).toEqual([
      { kind: 'paragraph', lines: ['We are hiring.', 'Join us.'] },
      { kind: 'bullets', items: ['A degree', 'Two years'] },
      { kind: 'paragraph', lines: ['Thanks'] },
    ]);
  });

  it('nothing written → no blocks; Windows line ends and blank-ish lines are fine; a dash without a space is text', () => {
    expect(plainTextBlocks('')).toEqual([]);
    expect(plainTextBlocks(null)).toEqual([]);
    expect(plainTextBlocks('a\r\n \r\nb')).toEqual([
      { kind: 'paragraph', lines: ['a'] },
      { kind: 'paragraph', lines: ['b'] },
    ]);
    expect(plainTextBlocks('-5 degrees')).toEqual([{ kind: 'paragraph', lines: ['-5 degrees'] }]);
  });
});

describe('the deadline on the school’s calendar', () => {
  it('counts whole days, across a month end and a leap day', () => {
    expect(daysUntil('2027-01-31', '2027-01-11')).toBe(20);
    expect(daysUntil('2027-01-11', '2027-01-11')).toBe(0);
    expect(daysUntil('2027-01-10', '2027-01-11')).toBe(-1);
    expect(daysUntil('2028-03-01', '2028-02-28')).toBe(2);
  });

  it('only a draft or an open job counts down; red at 7 days or fewer', () => {
    expect(deadlineState(listItem({ status: JobStatus.OPEN, deadline: '2027-01-19' }), TODAY)).toEqual({ kind: 'left', days: 8, soon: false });
    expect(deadlineState(listItem({ status: JobStatus.OPEN, deadline: '2027-01-18' }), TODAY)).toEqual({ kind: 'left', days: 7, soon: true });
    expect(deadlineState(listItem({ status: JobStatus.OPEN, deadline: '2027-01-10' }), TODAY)).toEqual({ kind: 'passed' });
    expect(deadlineState(listItem({ status: JobStatus.CLOSED, deadline: '2027-01-10' }), TODAY)).toEqual({ kind: 'quiet' });
    expect(deadlineState(listItem({ deadline: null }), TODAY)).toEqual({ kind: 'none' });
  });
});

describe('jobAbilities — the time walk’s “Actions shown”', () => {
  const ids = (status: JobStatus) => jobAbilities(listItem({ status }), { manage: true, today: TODAY }).map((a) => a.id);

  it('per status, and nothing without the manage key', () => {
    expect(ids(JobStatus.DRAFT)).toEqual(['edit', 'publish', 'copy', 'delete']);
    expect(ids(JobStatus.OPEN)).toEqual(['edit', 'close', 'copy']);
    expect(ids(JobStatus.CLOSED)).toEqual(['edit', 'reopen', 'archive', 'copy']);
    expect(ids(JobStatus.ARCHIVED)).toEqual(['copy']);
    expect(jobAbilities(listItem(), { manage: false, today: TODAY })).toEqual([]);
  });

  it('no action refuses on click: Publish waits for the API’s publishable, Archive for in-progress and unlinked hires', () => {
    const blockedOf = (job: Parameters<typeof jobAbilities>[0], id: string) =>
      jobAbilities(job, { manage: true, today: TODAY }).find((a) => a.id === id)?.blocked;
    expect(blockedOf(listItem(), 'publish')).toBeUndefined();
    expect(blockedOf(listItem({ publishable: false, publishMissing: ['description'] }), 'publish')).toEqual({
      key: 'recruitment.jobs.reasons.publishMissing',
      fields: ['description'],
    });
    expect(blockedOf(listItem({ publishable: false }), 'publish')?.key).toBe('recruitment.jobs.reasons.publishDeadlinePassed');
    const closed = { status: JobStatus.CLOSED } as const;
    expect(blockedOf(listItem({ ...closed }), 'archive')).toBeUndefined();
    expect(blockedOf(listItem({ ...closed, hiredWithoutEmployee: 2 }), 'archive')).toEqual({
      key: 'recruitment.jobs.reasons.archiveHires',
      values: { count: 2 },
    });
  });

  it('Reject the remaining N (G-5): on a Closed job with applications in progress, before Archive; never capped (one server call rejects them all)', () => {
    const closed = (inProgress: number) => listItem({ status: JobStatus.CLOSED, applications: counts({ NEW: inProgress }) });
    const of = (job: Parameters<typeof jobAbilities>[0], rejectApplications = true) =>
      jobAbilities(job, { manage: true, today: TODAY, rejectApplications });
    expect(of(closed(3)).map((a) => a.id)).toEqual(['edit', 'reopen', 'rejectRemaining', 'archive', 'copy']);
    expect(of(closed(3)).find((a) => a.id === 'rejectRemaining')?.blocked).toBeUndefined();
    expect(of(closed(201)).find((a) => a.id === 'rejectRemaining')?.blocked).toBeUndefined();
    // None left, or no right to reject applications: not offered.
    expect(of(closed(0)).map((a) => a.id)).not.toContain('rejectRemaining');
    expect(of(closed(3), false).map((a) => a.id)).not.toContain('rejectRemaining');
  });
});

describe('words for 0 (the shared translator’s zero form, in English too)', () => {
  const t = createTranslator({ recruitment: en } as unknown as MessageTree, 'en');

  it('reads “No applications”, “None in progress”, “No jobs”, “Last day today”', () => {
    expect(t('recruitment.counts.applications', { count: 0 })).toBe('No applications');
    expect(t('recruitment.jobs.applications.inProgress', { count: 0 })).toBe('None in progress');
    expect(t('recruitment.jobs.list.count', { count: 0 })).toBe('No jobs');
    expect(t('recruitment.jobs.deadline.daysLeft', { count: 0 })).toBe('Last day today');
    expect(t('recruitment.jobs.list.count', { count: 2 })).toBe('2 jobs');
  });

  it('a blocked Publish names the missing fields by their labels', () => {
    expect(blockedReason({ key: 'recruitment.jobs.reasons.publishMissing', fields: ['titleAr', 'description'] }, { t, locale: 'en' })).toBe(
      'Still missing: Title in Arabic, A description (English or Arabic). Edit it to fill them in.',
    );
  });
});

describe('the job form’s rules', () => {
  it('publishing needs both titles, the department, the employment type and one description', () => {
    expect(publishIssues(emptyJobForm(), TODAY).map((i) => i.field)).toEqual([
      'titleEn',
      'titleAr',
      'departmentId',
      'employmentType',
      'descriptionEn',
      'descriptionAr',
    ]);
    expect(publishIssues({ ...jobToForm(job()), descriptionEn: '', descriptionAr: 'وصف' }, TODAY)).toEqual([]);
  });

  it('a past deadline is refused when publishing; on a published job only when changed', () => {
    const late = { ...jobToForm(job()), deadline: '2027-01-10' };
    expect(publishIssues(late, TODAY).map((i) => i.field)).toEqual(['deadline']);
    expect(publishIssues(late, TODAY, { checkDeadline: false })).toEqual([]);
    expect(publishIssues({ ...late, deadline: TODAY }, TODAY)).toEqual([]);
  });

  it('an edit sends only what changed; the whole questions list when any of it did', () => {
    const saved = jobToForm(job());
    expect(formToEdit(saved, saved)).toEqual({});
    expect(formToEdit({ ...saved, openings: 3, stageId: '__none__' }, saved)).toEqual({ openings: 3, stageId: null });
    const relabelled = { ...saved, questions: [{ ...saved.questions[0]!, labelEn: 'Licence?' }] };
    expect(Object.keys(formToEdit(relabelled, saved))).toEqual(['questions']);
  });

  it('other stages (owner, 2026-12-05): named in the page’s language, sent as ids only when changed; the API’s refusal lands on the field', () => {
    const kg = { id: 's-kg', nameEn: 'KG', nameAr: 'رياض الأطفال', isActive: true };
    const saved = jobToForm(job({ otherStages: [kg] }), 'ar');
    expect(saved.otherStages).toEqual([{ id: 's-kg', label: 'رياض الأطفال' }]);
    expect(formToEdit(saved, saved)).toEqual({});
    expect(formToEdit({ ...saved, otherStages: [] }, saved)).toEqual({ otherStageIds: [] });
    expect(formToEdit({ ...saved, otherStages: [...saved.otherStages, { id: 's-prep', label: 'Prep' }] }, saved)).toEqual({
      otherStageIds: ['s-kg', 's-prep'],
    });
    expect(serverFieldIssues({ error: 'INVALID_OTHER_STAGES' })).toEqual([
      { field: 'otherStages', message: 'recruitment.jobs.form.errors.invalidOtherStages' },
    ]);
    expect(jobStagesText(listItem({ otherStages: [kg] }), { t: tr, locale: 'en' })).toBe(`${listItem().stage!.nameEn} · KG`);
    expect(jobStagesText(listItem({ stage: null, otherStages: [kg] }), { t: tr, locale: 'ar' })).toBe('رياض الأطفال');
    expect(jobStagesText(listItem({ stage: null }), { t: tr, locale: 'en' })).toBe('Whole school');
  });

  it('the API’s field lines land on their fields; a past deadline on the deadline', () => {
    expect(
      serverFieldIssues({ error: 'VALIDATION_FAILED', details: ['titleAr: Required', 'descriptionEn: x', 'questions.1.labelAr: y', 'nonsense'] }),
    ).toEqual([
      { field: 'titleAr', message: 'ui.form.required' },
      { field: 'descriptionEn', message: 'recruitment.jobs.form.errors.description' },
      { field: 'questions.1.labelAr', message: 'ui.form.required' },
    ]);
    expect(serverFieldIssues({ error: 'JOB_DEADLINE_PASSED' })).toEqual([
      { field: 'deadline', message: 'recruitment.jobs.form.errors.deadlinePassed' },
    ]);
    expect(serverFieldIssues({ error: 'JOB_ARCHIVED' })).toEqual([]);
  });
});

describe('jobErrorText — the stale action (409 JOB_STATUS_CHANGED)', () => {
  const messages = { recruitment: en } as unknown as MessageTree;
  const i18n = { t: createTranslator(messages, 'en'), has: (key: string) => key.startsWith('recruitment.'), locale: 'en' as const };
  const stale = (params: object) => ({ error: 'JOB_STATUS_CHANGED', message: 'x', params });

  it('names the person, the status and when (12-hour time)', () => {
    expect(jobErrorText(stale({ status: 'CLOSED', by: 'Mona Khalil', byKind: 'person', at: '2027-01-11T12:15:00.000Z' }), i18n)).toMatch(
      /^Mona Khalil changed this job to Closed on 11 Jan 2027, 2:15\sPM, so that action no longer applies\.$/,
    );
  });

  it('the nightly deadline close is “System”, in the screen’s language', () => {
    expect(jobErrorText(stale({ status: 'CLOSED', by: 'System', byKind: 'system', at: '2027-01-14T22:05:00.000Z' }), i18n)).toMatch(
      /^System changed this job to Closed on 15 Jan 2027, 12:05\sAM/,
    );
  });
});

// @vitest-environment jsdom
import '@/test/dom-polyfills';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
const refresh = vi.fn();
const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh, replace, prefetch: vi.fn() }),
  redirect: vi.fn(),
}));
vi.mock('next/link', async () => ({ default: (await import('../test/fixtures')).MockLink }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../apis', () => ({
  CREATE_JOB: vi.fn(),
  UPDATE_JOB: vi.fn(),
  PUBLISH_JOB: vi.fn(),
  // The pickers' choices come from the API (searched there, never here).
  GET_DEPARTMENTS: vi.fn(),
  GET_STAGES: vi.fn(),
  GET_JOB_TITLES: vi.fn(),
}));

import { JobQuestionType, JobStatus, type Job } from '@school-erp/shared';
import { CREATE_JOB, GET_DEPARTMENTS, PUBLISH_JOB, UPDATE_JOB } from '../apis';
import { DEPARTMENT, job, ok, page, renderRecruitment, TODAY } from '../test/fixtures';
import { JobDetails } from './job-details';
import { JobForm } from './job-form';

const create = vi.mocked(CREATE_JOB);
const update = vi.mocked(UPDATE_JOB);
const publish = vi.mocked(PUBLISH_JOB);

const REQUIRED = 'This field is required.';
const DESCRIPTION = 'Write a description in English or Arabic.';

function renderForm(saved?: Job, extra: { publishFailed?: string } = {}) {
  return renderRecruitment(<JobForm basePath="/en/recruitment/jobs" job={saved} today={TODAY} {...extra} />);
}

describe('Job form — refusals and hand-overs', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('a new job whose publish is refused after its draft is saved: its own form opens with the code, once, in the URL', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    create.mockResolvedValue(ok(job({ id: '00000000-0000-4000-8000-000000000321' })) as Awaited<ReturnType<typeof CREATE_JOB>>);
    // The deadline passed between the form's check and the publish (midnight): refused once saved.
    publish.mockResolvedValue({ success: false, status: 400, error: 'JOB_DEADLINE_PASSED', message: 'x' } as Awaited<ReturnType<typeof PUBLISH_JOB>>);
    vi.mocked(GET_DEPARTMENTS).mockResolvedValue(page([DEPARTMENT]) as Awaited<ReturnType<typeof GET_DEPARTMENTS>>);
    renderRecruitment(<JobForm basePath="/en/recruitment/jobs" today={TODAY} />);
    await user.type(screen.getByRole('textbox', { name: /^Title in English/ }), 'Maths teacher');
    await user.type(screen.getByRole('textbox', { name: /^Title in Arabic/ }), 'معلم رياضيات');
    await user.click(screen.getByRole('combobox', { name: 'Department' }));
    await user.click(await screen.findByRole('option', { name: 'Teaching' }));
    await user.click(screen.getByRole('combobox', { name: 'Employment type' }));
    await user.click(await screen.findByRole('option', { name: 'Full-time' }));
    await user.type(screen.getByRole('textbox', { name: /^Description in English/ }), 'Teach maths.');
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(publish).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000321'));
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('/en/recruitment/jobs/00000000-0000-4000-8000-000000000321/edit?publishFailed=JOB_DEADLINE_PASSED'),
    );
    cleanup();
    vi.clearAllMocks();
    // The draft's edit form, handed the code: the reason at the top, the deadline marked, the URL cleared.
    renderForm(job({ id: '00000000-0000-4000-8000-000000000321', deadline: '2027-01-10' }), { publishFailed: 'JOB_DEADLINE_PASSED' });
    expect(
      screen.getByText(
        'The job was saved as a draft, but it couldn’t be published: The deadline has passed. Pick today or a later day, or clear it.',
      ),
    ).toBeTruthy();
    expect(await screen.findAllByText('The deadline has passed. Pick today or a later day, or clear it.')).not.toHaveLength(0);
    expect(replace).toHaveBeenCalledWith('/en/recruitment/jobs/00000000-0000-4000-8000-000000000321/edit', { scroll: false });
  });

  it('a stale save (the first application arrived and locked the questions) shows the notice with Reload', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    update.mockResolvedValue({ success: false, status: 409, error: 'JOB_QUESTIONS_LOCKED', message: 'x' } as Awaited<ReturnType<typeof UPDATE_JOB>>);
    renderForm(job());
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    await user.type(screen.getAllByRole('textbox', { name: /^Question in English/ })[1]!, 'Licence number?');
    await user.type(screen.getAllByRole('textbox', { name: /^Question in Arabic/ })[1]!, 'رقم الرخصة؟');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    const notice = await screen.findByTestId('job-stale');
    expect(notice.textContent).toMatch(/This job was changed since you opened it, so that action no longer applies\. This job has applications/);
    expect(within(notice).getByRole('button', { name: 'Reload' })).toBeTruthy();
  });

  it('Cancel is a real disabled button while a save runs', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    type Res = Awaited<ReturnType<typeof UPDATE_JOB>>;
    let resolve: (v: Res) => void = () => undefined;
    update.mockReturnValue(new Promise<Res>((r) => (resolve = r)));
    renderForm(job());
    await user.type(screen.getByRole('textbox', { name: /^Title in English/ }), ' (KG)');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    const cancel = await screen.findByRole('button', { name: 'Cancel' });
    expect((cancel as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('link', { name: 'Cancel' })).toBeNull();
    resolve(ok(job()) as Res);
  });

  it('an Open job past its deadline (before the nightly close): the saved day stays valid, with what to do about it', () => {
    renderForm(job({ status: JobStatus.OPEN, deadline: '2027-01-10' }));
    expect(
      screen.getByText('This deadline has passed: the job no longer takes applications. Close it, or pick today or a later day.'),
    ).toBeTruthy();
  });
});

describe('Job form — what publishing checks (scenario 1, job_publish_validates_fields_and_deadline)', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('Publish with nothing filled: every gap under its field, and nothing is sent', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderForm();
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Fix the fields marked in red first.')).toBeTruthy();
    // Both titles, the department and the employment type…
    expect(screen.getAllByText(REQUIRED)).toHaveLength(4);
    // …and a description in either language (said under both).
    expect(screen.getAllByText(DESCRIPTION)).toHaveLength(2);
    expect(create).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('a past deadline is said under the deadline before any request (it is still a draft)', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderForm(job({ deadline: '2027-01-10' }));
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('The deadline has passed. Pick today or a later day, or clear it.')).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('a deadline of today is fine: the draft publishes (nothing changed, so nothing is saved first)', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    publish.mockResolvedValue(ok(job({ status: JobStatus.OPEN })) as Awaited<ReturnType<typeof PUBLISH_JOB>>);
    const saved = job({ deadline: TODAY });
    renderForm(saved);
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(publish).toHaveBeenCalledWith(saved.id));
    expect(update).not.toHaveBeenCalled();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en/recruitment/jobs'));
  });

  it('Save draft keeps an incomplete job (a title alone), as the API allows', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    create.mockResolvedValue(ok(job()) as Awaited<ReturnType<typeof CREATE_JOB>>);
    renderForm();
    await user.type(screen.getByRole('textbox', { name: /^Title in English/ }), 'Maths teacher');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        titleEn: 'Maths teacher',
        titleAr: '',
        departmentId: null,
        stageId: null,
        otherStageIds: [],
        jobTitleId: null,
        employmentType: null,
        openings: 1,
        deadline: null,
        descriptionEn: null,
        descriptionAr: null,
        requirementsEn: null,
        requirementsAr: null,
        questions: [],
      }),
    );
    expect(publish).not.toHaveBeenCalled();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en/recruitment/jobs'));
  });

  it('a published job saves only what changed, under the publish checks (an emptied title is refused here)', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    update.mockResolvedValue(ok(job()) as Awaited<ReturnType<typeof UPDATE_JOB>>);
    // An Open job past its deadline, before the nightly close: the untouched deadline isn't sent.
    const saved = job({ status: JobStatus.OPEN, deadline: '2027-01-10' });
    renderForm(saved);
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    const titleAr = screen.getByRole('textbox', { name: /^Title in Arabic/ });
    await user.clear(titleAr);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(REQUIRED)).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
    await user.type(titleAr, 'مدرس رياضيات');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(saved.id, { titleAr: 'مدرس رياضيات' }));
  });

  it('a stale publish names who changed the job and when, and offers Reload — nothing else is said wrong', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    publish.mockResolvedValue({
      success: false,
      status: 409,
      error: 'JOB_STATUS_CHANGED',
      message: 'x',
      params: { status: 'ARCHIVED', by: 'Hana Fathy', at: '2027-01-11T07:05:00.000Z' },
    } as Awaited<ReturnType<typeof PUBLISH_JOB>>);
    renderForm(job());
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    const notice = await screen.findByTestId('job-stale');
    expect(notice.textContent).toMatch(/Hana Fathy changed this job to Archived on 11 Jan 2027, 9:05\sAM/);
    expect(within(notice).getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('Job form — questions', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('locked once the job has an application: says why; no add, remove or move; type and required fixed; wording still editable', () => {
    renderForm(job({ status: JobStatus.OPEN, questionsLocked: true }));
    expect(screen.getByTestId('questions-locked').textContent).toMatch(/This job has applications, so its questions can’t be added, removed, reordered/);
    expect(screen.queryByRole('button', { name: 'Add question' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove question 1' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Move question 1 down' })).toBeNull();
    expect((screen.getByRole('combobox', { name: 'Answer type' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('switch', { name: 'Required' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('textbox', { name: /^Question in English/ }) as HTMLInputElement).disabled).toBe(false);
  });

  it('a label fix on a locked job is saved (only the wording changes)', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    update.mockResolvedValue(ok(job()) as Awaited<ReturnType<typeof UPDATE_JOB>>);
    const saved = job({ status: JobStatus.OPEN, questionsLocked: true, deadline: null });
    renderForm(saved);
    const label = screen.getByRole('textbox', { name: /^Question in English/ });
    await user.clear(label);
    await user.type(label, 'Do you hold a valid teaching licence?');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(saved.id, {
        questions: [{ id: saved.questions[0]!.id, labelEn: 'Do you hold a valid teaching licence?', labelAr: 'هل لديك رخصة تدريس؟', type: JobQuestionType.YES_NO, required: true }],
      }),
    );
  });

  it('unlocked: questions are added, then at 10 Add is disabled and says why', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const nine = Array.from({ length: 9 }, (_, i) => ({
      id: `00000000-0000-4000-8000-0000000002${String(i).padStart(2, '0')}`,
      labelEn: `Question ${i + 1}`,
      labelAr: `سؤال ${i + 1}`,
      type: JobQuestionType.SHORT_TEXT,
      required: false,
      sortOrder: i,
    }));
    renderForm(job({ questions: nine }));
    expect(screen.queryByText('That’s the most a job can have (10).')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    expect(screen.getAllByTestId('job-question')).toHaveLength(10);
    expect((screen.getByRole('button', { name: 'Add question' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('That’s the most a job can have (10).')).toBeTruthy();
  });

  it('a new question needs its wording in both languages', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderForm(job({ questions: [] }));
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    const question = screen.getByTestId('job-question');
    expect(await within(question).findAllByText(REQUIRED)).toHaveLength(2);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('Job form — an archived job', () => {
  afterEach(cleanup);

  it('is read-only and says why: no save, fields disabled', () => {
    renderForm(job({ status: JobStatus.ARCHIVED }));
    expect(screen.getByTestId('job-archived').textContent).toMatch(/This job is archived/);
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect((screen.getByRole('textbox', { name: /^Title in English/ }) as HTMLInputElement).disabled).toBe(true);
  });
});

describe('Job form — the edit skeleton takes the job’s shape (plan T14)', () => {
  afterEach(cleanup);

  it('draws as many empty questions as the job has, locked when it is, and that status’s bar', () => {
    renderRecruitment(
      <JobForm basePath="/en/recruitment/jobs" today={TODAY} skeleton={{ status: JobStatus.OPEN, questions: 2, questionsLocked: true }} />,
    );
    expect(screen.getAllByTestId('job-question')).toHaveLength(2);
    expect(screen.getByTestId('questions-locked')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add question' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
    for (const input of screen.getAllByRole('textbox', { name: /^Question in English/ })) {
      expect((input as HTMLInputElement).value).toBe('');
    }
    cleanup();

    renderRecruitment(
      <JobForm basePath="/en/recruitment/jobs" today={TODAY} skeleton={{ status: JobStatus.DRAFT, questions: 0, questionsLocked: false }} />,
    );
    expect(screen.queryAllByTestId('job-question')).toHaveLength(0);
    expect(screen.queryByTestId('questions-locked')).toBeNull();
  });
});

describe('E10 — no main stage is "whole school" only while the job has no other stage (owner, 2026-12-05)', () => {
  afterEach(cleanup);
  const KG = { id: '00000000-0000-4000-8000-000000000077', nameEn: 'Kindergarten', nameAr: 'رياض الأطفال', isActive: true };
  const STAGE_HINT_OTHERS = 'Who sees the job in the ERP, and where it is on the website. With no main stage, the job is at its other stages only.';
  const stageFact = () => screen.getByText('Stage').parentElement!;

  it('the form: with other stages the empty choice says "No main stage" and the hint says so; with none, "Whole school"', () => {
    renderForm(job({ status: JobStatus.DRAFT, stage: null, otherStages: [KG] }));
    expect(screen.getByRole('combobox', { name: 'Stage' }).textContent).toContain('No main stage');
    expect(screen.getByText(STAGE_HINT_OTHERS)).toBeTruthy();
    cleanup();

    renderForm(job({ status: JobStatus.DRAFT, stage: null, otherStages: [] }));
    expect(screen.getByRole('combobox', { name: 'Stage' }).textContent).toContain('Whole school');
    expect(screen.queryByText(STAGE_HINT_OTHERS)).toBeNull();
  });

  it('the job’s details: "No main stage" beside its other stages; "Whole school" only with no stages at all', () => {
    renderRecruitment(<JobDetails job={job({ stage: null, otherStages: [KG] })} />);
    expect(stageFact().textContent).toContain('No main stage');
    expect(screen.getByText('Kindergarten')).toBeTruthy();
    cleanup();

    renderRecruitment(<JobDetails job={job({ stage: null, otherStages: [] })} />);
    expect(stageFact().textContent).toContain('Whole school');
  });
});

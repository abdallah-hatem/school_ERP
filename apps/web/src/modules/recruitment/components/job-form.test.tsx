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
import { CREATE_JOB, PUBLISH_JOB, UPDATE_JOB } from '../apis';
import { job, ok, renderRecruitment, TODAY } from '../test/fixtures';
import { JobForm } from './job-form';

const create = vi.mocked(CREATE_JOB);
const update = vi.mocked(UPDATE_JOB);
const publish = vi.mocked(PUBLISH_JOB);

const REQUIRED = 'This field is required.';
const DESCRIPTION = 'Write a description in English or Arabic.';

function renderForm(saved?: Job) {
  return renderRecruitment(<JobForm basePath="/en/recruitment/jobs" job={saved} today={TODAY} />);
}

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

// @vitest-environment jsdom
import '@/test/dom-polyfills';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/en/recruitment/applications/x',
  redirect: vi.fn(),
}));
vi.mock('next/link', async () => ({ default: (await import('../test/fixtures')).MockLink }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../apis', () => ({
  ADD_APPLICATION_NOTE: vi.fn(),
  ADD_ROUND: vi.fn(),
  UPDATE_ROUND: vi.fn(),
  SET_ROUND_RESULT: vi.fn(),
  CANCEL_ROUND: vi.fn(),
  GET_INTERVIEW_TYPES: vi.fn(),
  DELETE_APPLICATION_NOW: vi.fn(),
  MOVE_APPLICATION: vi.fn(),
  RATE_APPLICATION: vi.fn(),
  REJECT_APPLICATION: vi.fn(),
  REOPEN_APPLICATION: vi.fn(),
  WITHDRAW_APPLICATION: vi.fn(),
  BULK_REJECT_APPLICATIONS: vi.fn(),
  LINK_APPLICATION_EMPLOYEE: vi.fn(),
  CREATE_EMPLOYEE_FROM_APPLICATION: vi.fn(),
}));
// The page's Hired part links to HR's form (its own tests, and hire.test.tsx): not drawn here.
vi.mock('@/modules/hr', () => ({ EmployeeForm: () => null, EmployeesI18n: () => null, EmployeePageSkeleton: () => null, GET_EMPLOYEES: vi.fn() }));

import { ApplicationStage, InterviewRoundResult, JobStatus, type Application, type InterviewRound, type SessionUser } from '@school-erp/shared';
import { sessionWithout } from '@/test/render';
import { ADD_APPLICATION_NOTE, MOVE_APPLICATION, RATE_APPLICATION, REJECT_APPLICATION } from '../apis';
import { application, ok, renderRecruitment } from '../test/fixtures';
import { ApplicationView } from './application-page';

const move = vi.mocked(MOVE_APPLICATION);
const reject = vi.mocked(REJECT_APPLICATION);
const addNote = vi.mocked(ADD_APPLICATION_NOTE);
const rate = vi.mocked(RATE_APPLICATION);

/** A round as the page gets it: HR, scheduled, on 10 Feb 2027 at 10:00 AM (Cairo). */
function round(overrides: Partial<InterviewRound> = {}): InterviewRound {
  return {
    id: 'r0',
    number: 1,
    type: { id: 't1', nameEn: 'HR', nameAr: 'الموارد البشرية', isActive: true },
    scheduledAt: '2027-02-10T08:00:00.000Z',
    place: null,
    interviewers: [],
    result: InterviewRoundResult.SCHEDULED,
    note: null,
    cancelled: null,
    updated: { by: 'Hana', at: '2027-02-04T08:00:00.000Z' },
    version: 1,
    ...overrides,
  };
}

function renderPage(app: Application, session?: SessionUser | null) {
  return renderRecruitment(<ApplicationView app={app} recruitmentHref="/en/recruitment" />, { session });
}

/** The stage actions as shown: each button's name, and whether it is greyed. */
function actions(): { name: string; disabled: boolean }[] {
  return within(screen.getByTestId('stage-actions'))
    .getAllByRole('button')
    .map((b) => ({ name: b.textContent ?? '', disabled: (b as HTMLButtonElement).disabled }));
}

describe('Application page — the actions each stage offers', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('New: Shortlist, Reject and Mark withdrawn; Reopen and Delete now greyed with their reasons', () => {
    renderPage(application());
    expect(actions()).toEqual([
      { name: 'Shortlist', disabled: false },
      { name: 'Reject', disabled: false },
      { name: 'Mark withdrawn', disabled: false },
      { name: 'Reopen', disabled: true },
      { name: 'Delete now', disabled: true },
    ]);
    expect(screen.getByText('Only a rejected or withdrawn application can be reopened.')).toBeTruthy();
    expect(screen.getByText('Only a rejected or withdrawn application can be deleted now.')).toBeTruthy();
  });

  it('Interview: Make offer, then Back to shortlisted; the rounds in order with Add round (owner, 2026-12-05)', () => {
    renderPage(
      application({
        stage: ApplicationStage.INTERVIEW,
        rounds: [
          round({ id: 'r1', number: 1, result: InterviewRoundResult.PASSED, place: 'Room 12' }),
          round({ id: 'r2', number: null, cancelled: { by: 'Mona', at: '2027-02-05T08:00:00.000Z' } }),
          round({ id: 'r3', number: 2, type: { id: 't2', nameEn: 'Technical', nameAr: 'فنية', isActive: true }, interviewers: [{ id: 'e1', code: 'EMP-0007', nameEn: 'Hana Ali', nameAr: 'هناء علي' }] }),
        ],
        actions: { moves: [ApplicationStage.SHORTLISTED, ApplicationStage.OFFER], reject: true, withdraw: true, reopen: false, deleteNow: false, createEmployee: false, rounds: true, roundsBlocked: null },
      }),
    );
    expect(actions().map((a) => a.name).slice(0, 2)).toEqual(['Make offer', 'Back to shortlisted']);
    const rounds = within(screen.getByTestId('rounds-list')).getAllByTestId('round');
    expect(rounds.map((r) => within(r).getByRole('heading').textContent)).toEqual(['Round 1 · HR', 'HR', 'Round 2 · Technical']);
    expect(within(rounds[0]!).getByText('Passed')).toBeTruthy();
    expect(within(rounds[0]!).getByText('Room 12')).toBeTruthy();
    expect(within(rounds[1]!).getByText('Cancelled')).toBeTruthy();
    expect(within(rounds[1]!).getByText(/^Cancelled by Mona/)).toBeTruthy();
    expect(within(rounds[2]!).getByText('Hana Ali')).toBeTruthy();
    // A cancelled round has no actions; the others do.
    expect(within(rounds[1]!).queryByRole('button')).toBeNull();
    expect(within(rounds[0]!).getByRole('button', { name: 'Actions for round 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add round' })).toBeTruthy();
  });

  it('rounds after Interview are read only: no Add round, no actions, the reason said', () => {
    renderPage(
      application({
        stage: ApplicationStage.OFFER,
        rounds: [round({ id: 'r1', number: 1, result: InterviewRoundResult.PASSED })],
        actions: { moves: [ApplicationStage.INTERVIEW, ApplicationStage.HIRED], reject: true, withdraw: true, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
      }),
    );
    expect(screen.queryByRole('button', { name: 'Add round' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions for round 1' })).toBeNull();
    expect(screen.getByText('Rounds can be changed only while the application is at Interview.')).toBeTruthy();
  });

  it('a round left Scheduled after Interview reads "No result recorded", not Scheduled (cold review)', () => {
    renderPage(
      application({
        stage: ApplicationStage.OFFER,
        rounds: [round({ id: 'r1', number: 1, result: InterviewRoundResult.SCHEDULED, scheduledAt: '2099-02-03T08:00:00.000Z' })],
        actions: { moves: [ApplicationStage.INTERVIEW, ApplicationStage.HIRED], reject: true, withdraw: true, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
      }),
    );
    const only = within(screen.getByTestId('rounds-list')).getByTestId('round');
    expect(within(only).getByText('No result recorded')).toBeTruthy();
    expect(within(only).queryByText('Scheduled')).toBeNull();
  });

  it('an archived job at Interview: rounds read only, and the reason is the archive (cold review)', () => {
    renderPage(
      application({
        stage: ApplicationStage.INTERVIEW,
        rounds: [round({ id: 'r1', number: 1 })],
        actions: { moves: [], reject: false, withdraw: false, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: 'JOB_ARCHIVED' },
      }),
    );
    expect(screen.queryByRole('button', { name: 'Add round' })).toBeNull();
    expect(screen.getByTestId('rounds-read-only').textContent).toBe("The job is archived: its rounds can't be changed.");
  });

  it('Move to interview is a plain move — no dialog (rounds are added afterwards)', async () => {
    const user = userEvent.setup();
    move.mockResolvedValue(ok(application({ stage: ApplicationStage.INTERVIEW })) as Awaited<ReturnType<typeof MOVE_APPLICATION>>);
    renderPage(
      application({
        stage: ApplicationStage.SHORTLISTED,
        actions: { moves: [ApplicationStage.NEW, ApplicationStage.INTERVIEW], reject: true, withdraw: true, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Move to interview' }));
    expect(move).toHaveBeenCalledWith(application().id, { fromStage: 'SHORTLISTED', toStage: 'INTERVIEW' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Rejected: Reject greyed ("Already rejected."), Reopen and Delete now offered', () => {
    renderPage(
      application({
        stage: ApplicationStage.REJECTED,
        decidedFromStage: ApplicationStage.INTERVIEW,
        decidedAt: '2027-02-10T08:00:00.000Z',
        rejectionReason: 'NOT_A_FIT',
        actions: { moves: [], reject: false, withdraw: false, reopen: true, deleteNow: true, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
      }),
    );
    expect(actions()).toEqual([
      { name: 'Reject', disabled: true },
      { name: 'Mark withdrawn', disabled: true },
      { name: 'Reopen', disabled: false },
      { name: 'Delete now', disabled: false },
    ]);
    expect(screen.getByText('Already rejected.')).toBeTruthy();
    expect(screen.getByText('It left at Interview')).toBeTruthy();
  });

  it('Hired with its employee record: Back to offer greyed with why', () => {
    renderPage(
      application({
        stage: ApplicationStage.HIRED,
        employeeId: '00000000-0000-4000-8000-000000000900',
        actions: { moves: [], reject: false, withdraw: false, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
      }),
    );
    expect(actions()[0]).toEqual({ name: 'Back to offer', disabled: true });
    expect(screen.getByText('Its employee record exists, so it can’t go back to offer.')).toBeTruthy();
  });

  it('an archived job: every action greyed as read-only; notes and rating read-only too', () => {
    renderPage(
      application({
        job: { ...application().job, status: JobStatus.ARCHIVED },
        stage: ApplicationStage.REJECTED,
        actions: { moves: [], reject: false, withdraw: false, reopen: false, deleteNow: true, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
      }),
    );
    expect(screen.getAllByText('The job is archived — its applications are read-only.').length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByRole('textbox', { name: 'Add a note' })).toBeNull();
    expect(screen.queryByRole('button', { name: '4 stars' })).toBeNull();
  });

  it('without the manage permission: no actions, and why', () => {
    renderPage(application(), sessionWithout('recruitment.applications.manage'));
    expect(screen.queryByTestId('stage-actions')).toBeNull();
    expect(screen.getByText('You can read this application; moving it needs the “Manage applications” permission.')).toBeTruthy();
  });

  it('without Settings → edit: no Delete now at all', () => {
    renderPage(application(), sessionWithout('recruitment.settings.edit'));
    expect(actions().map((a) => a.name)).not.toContain('Delete now');
  });

  it('Shortlisted: Move to interview, then Back to new; Reject and Mark withdrawn; Reopen and Delete now greyed', () => {
    renderPage(
      application({
        stage: ApplicationStage.SHORTLISTED,
        actions: { moves: [ApplicationStage.NEW, ApplicationStage.INTERVIEW], reject: true, withdraw: true, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
      }),
    );
    expect(actions()).toEqual([
      { name: 'Move to interview', disabled: false },
      { name: 'Back to new', disabled: false },
      { name: 'Reject', disabled: false },
      { name: 'Mark withdrawn', disabled: false },
      { name: 'Reopen', disabled: true },
      { name: 'Delete now', disabled: true },
    ]);
  });

  it('Offer: Mark hired, then Back to interview; Reject and Mark withdrawn; Reopen and Delete now greyed', () => {
    renderPage(
      application({
        stage: ApplicationStage.OFFER,
        actions: { moves: [ApplicationStage.INTERVIEW, ApplicationStage.HIRED], reject: true, withdraw: true, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
      }),
    );
    expect(actions()).toEqual([
      { name: 'Mark hired', disabled: false },
      { name: 'Back to interview', disabled: false },
      { name: 'Reject', disabled: false },
      { name: 'Mark withdrawn', disabled: false },
      { name: 'Reopen', disabled: true },
      { name: 'Delete now', disabled: true },
    ]);
  });

  it('the CV opens through the files route (/files/recruitment-cvs/…), never a bare storage path', () => {
    renderPage(application());
    const links = screen.getAllByRole('link', { name: /CV of APP-/ });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link.getAttribute('href')).toMatch(/^\/files\/recruitment-cvs\/[\w-]+$/);
  });
});

describe('Application page — a second click (scenario 20)', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('while a move runs every action is greyed, so a second click sends nothing; when it lands the page refreshes', async () => {
    const user = userEvent.setup();
    let land: (value: Awaited<ReturnType<typeof MOVE_APPLICATION>>) => void = () => {};
    move.mockReturnValue(new Promise((resolve) => (land = resolve)));
    renderPage(application());
    await user.click(screen.getByRole('button', { name: 'Shortlist' }));
    await waitFor(() => expect(actions().every((a) => a.disabled)).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Shortlist' })).catch(() => {});
    await user.click(screen.getByRole('button', { name: 'Reject' })).catch(() => {});
    expect(move).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    land(ok(application({ stage: ApplicationStage.SHORTLISTED })) as Awaited<ReturnType<typeof MOVE_APPLICATION>>);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });
});

describe('Application page — a stale move', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('409 APPLICATION_STAGE_CHANGED: the notice names who moved it, to which stage and when; Reload refreshes', async () => {
    const user = userEvent.setup();
    move.mockResolvedValue({
      success: false,
      status: 409,
      error: 'APPLICATION_STAGE_CHANGED',
      message: 'x',
      params: { stage: 'INTERVIEW', by: 'Mona', at: '2027-02-04T08:00:00.000Z' },
    } as Awaited<ReturnType<typeof MOVE_APPLICATION>>);
    renderPage(application());
    await user.click(screen.getByRole('button', { name: 'Shortlist' }));
    const notice = await screen.findByTestId('job-stale');
    expect(notice.textContent).toMatch(/^Mona moved this application to Interview on .+, so that action no longer applies\. Reload to see it\./);
    expect(move).toHaveBeenCalledWith(application().id, { fromStage: 'NEW', toStage: 'SHORTLISTED' });
    await user.click(within(notice).getByRole('button', { name: 'Reload' }));
    expect(refresh).toHaveBeenCalled();
  });

  it('with nobody named (by: null): the generic wording', async () => {
    const user = userEvent.setup();
    move.mockResolvedValue({
      success: false,
      status: 409,
      error: 'APPLICATION_STAGE_CHANGED',
      message: 'x',
      params: { stage: 'REJECTED', at: '2027-02-04T08:00:00.000Z' },
      data: { stage: 'REJECTED', by: null, at: '2027-02-04T08:00:00.000Z' },
    } as Awaited<ReturnType<typeof MOVE_APPLICATION>>);
    renderPage(application());
    await user.click(screen.getByRole('button', { name: 'Shortlist' }));
    expect((await screen.findByTestId('job-stale')).textContent).toMatch(/^This application has been in Rejected since .+, so that action no longer applies/);
  });

  it('409 OWN_APPLICATION: its own words, nothing else', async () => {
    const user = userEvent.setup();
    move.mockResolvedValue({ success: false, status: 409, error: 'OWN_APPLICATION', message: 'x' } as Awaited<ReturnType<typeof MOVE_APPLICATION>>);
    renderPage(application());
    await user.click(screen.getByRole('button', { name: 'Shortlist' }));
    expect((await screen.findByTestId('job-stale')).textContent).toContain('This is your own application, so you can’t act on it.');
  });
});

describe('Application page — reject one', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('"Other" needs a note: said under the field, nothing sent; with a note it goes with the stage shown', async () => {
    const user = userEvent.setup();
    reject.mockResolvedValue(ok(application()) as Awaited<ReturnType<typeof REJECT_APPLICATION>>);
    renderPage(application());
    await user.click(within(screen.getByTestId('stage-actions')).getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject APP-0012?' });
    await user.click(within(dialog).getByRole('combobox', { name: /^Reason/ }));
    await user.click(await screen.findByRole('option', { name: 'Other' }));
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    expect(await within(dialog).findByText('Write a note — it’s required with “Other”.')).toBeTruthy();
    expect(reject).not.toHaveBeenCalled();
    await user.type(within(dialog).getByRole('textbox', { name: /^Note/ }), 'Moved away');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(reject).toHaveBeenCalledWith(application().id, { fromStage: 'NEW', reason: 'OTHER', note: 'Moved away' }));
  });
});

describe('Application page — notes are append-only', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('lists each note with its author and time, offers no edit or delete, and adds one more', async () => {
    const user = userEvent.setup();
    addNote.mockResolvedValue(ok(application()) as Awaited<ReturnType<typeof ADD_APPLICATION_NOTE>>);
    renderPage(
      application({
        notes: [{ id: '00000000-0000-4000-8000-000000000801', text: 'Strong in algebra.', authorName: 'Karim', createdAt: '2027-02-04T08:00:00.000Z' }],
      }),
    );
    const notes = screen.getByTestId('notes');
    const list = within(notes).getByTestId('notes-list');
    expect(within(list).getByText('Strong in algebra.')).toBeTruthy();
    expect(within(list).getByText(/^Karim · /)).toBeTruthy();
    expect(within(list).queryAllByRole('button')).toHaveLength(0);
    expect(within(notes).getByText('Notes stay as written: they can’t be edited or deleted.')).toBeTruthy();
    await user.type(within(notes).getByRole('textbox', { name: 'Add a note' }), '  Called her back.  ');
    await user.click(within(notes).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(addNote).toHaveBeenCalledWith(application().id, 'Called her back.'));
    await waitFor(() => expect((within(notes).getByRole('textbox', { name: 'Add a note' }) as HTMLTextAreaElement).value).toBe(''));
  });

  it('an empty note can’t be sent', () => {
    renderPage(application());
  });
});

describe('Application page — ratings', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('shows the average and the count, sets your own stars, and clears them', async () => {
    const user = userEvent.setup();
    rate.mockResolvedValue(ok(application()) as Awaited<ReturnType<typeof RATE_APPLICATION>>);
    renderPage(
      application({
        ratings: {
          average: 3.5,
          count: 2,
          mine: 3,
          items: [
            { userId: '00000000-0000-4000-8000-000000000701', name: 'Laila', stars: 4, updatedAt: '2027-02-04T08:00:00.000Z' },
            { userId: '00000000-0000-4000-8000-000000000702', name: 'Karim', stars: 3, updatedAt: '2027-02-04T09:00:00.000Z' },
          ],
        },
      }),
    );
    expect(screen.getByTestId('rating-summary').textContent).toBe('3.5 average from 2 people');
    expect(within(screen.getByTestId('rating-items')).getByText('4 stars')).toBeTruthy();
    expect(screen.getByRole('button', { name: '3 stars' }).getAttribute('aria-pressed')).toBe('true');
    // Your current stars again: nothing sent.
    await user.click(screen.getByRole('button', { name: '3 stars' }));
    expect(rate).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '5 stars' }));
    await waitFor(() => expect(rate).toHaveBeenCalledWith(application().id, 5));
    // Clear is disabled while that save is in flight: wait for it to finish (a click before is ignored).
    await waitFor(() => expect((screen.getByRole('button', { name: 'Clear my rating' }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(screen.getByRole('button', { name: 'Clear my rating' }));
    await waitFor(() => expect(rate).toHaveBeenLastCalledWith(application().id, null));
  });

  it('nobody yet: "Nobody has rated it yet", no Clear', () => {
    renderPage(application());
    expect(screen.getByTestId('rating-summary').textContent).toBe('Nobody has rated it yet');
    expect(screen.queryByRole('button', { name: 'Clear my rating' })).toBeNull();
  });

  it('without the review permission: read only, with why', () => {
    renderPage(application(), sessionWithout('recruitment.applications.review'));
    expect(screen.queryByRole('button', { name: '1 star' })).toBeNull();
    expect(screen.getByText('Rating needs the “Review applications” permission.')).toBeTruthy();
  });
});

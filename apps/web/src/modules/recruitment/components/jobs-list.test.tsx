// @vitest-environment jsdom
import '@/test/dom-polyfills';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh, replace: vi.fn(), prefetch: vi.fn() }),
  redirect: vi.fn(),
}));
vi.mock('next/link', async () => ({ default: (await import('../test/fixtures')).MockLink }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../apis', () => ({
  ARCHIVE_JOB: vi.fn(),
  CLOSE_JOB: vi.fn(),
  COPY_JOB: vi.fn(),
  DELETE_JOB: vi.fn(),
  PUBLISH_JOB: vi.fn(),
  REJECT_REMAINING_APPLICATIONS: vi.fn(),
  REOPEN_JOB: vi.fn(),
  GET_DEPARTMENTS: vi.fn(),
  GET_STAGES: vi.fn(),
}));

import { JobStatus, PAGINATION, type JobListItem, type SessionUser } from '@school-erp/shared';
import { menuItemNames, openRowActions } from '@/test/row-actions';
import { sessionWith, sessionWithout } from '@/test/render';
import { ARCHIVE_JOB, CLOSE_JOB, COPY_JOB, DELETE_JOB, PUBLISH_JOB, REJECT_REMAINING_APPLICATIONS, REOPEN_JOB } from '../apis';
import { counts, listItem, ok, renderRecruitment, TODAY } from '../test/fixtures';
import { RecruitmentI18n } from '../messages';
import { JobsList } from './jobs-list';

const close = vi.mocked(CLOSE_JOB);
const publish = vi.mocked(PUBLISH_JOB);
const reopen = vi.mocked(REOPEN_JOB);
const copy = vi.mocked(COPY_JOB);
const remove = vi.mocked(DELETE_JOB);
const archive = vi.mocked(ARCHIVE_JOB);
const rejectRemaining = vi.mocked(REJECT_REMAINING_APPLICATIONS);

const query = { page: PAGINATION.defaultPage, limit: PAGINATION.defaultLimit };

function renderList(rows: JobListItem[], session?: SessionUser | null) {
  return renderRecruitment(<JobsList basePath="/en/recruitment/jobs" query={query} today={TODAY} rows={rows} total={rows.length} />, { session });
}

const draft = listItem({ id: '00000000-0000-4000-8000-000000000101', titleEn: 'Draft job', status: JobStatus.DRAFT });
const open = listItem({ id: '00000000-0000-4000-8000-000000000102', titleEn: 'Open job', status: JobStatus.OPEN, accepting: true });
const closed = listItem({
  id: '00000000-0000-4000-8000-000000000103',
  titleEn: 'Closed job',
  status: JobStatus.CLOSED,
  deadline: '2027-01-05',
  closedAt: '2027-01-05T21:59:59.999Z',
  closedHow: 'DEADLINE',
});
const archived = listItem({ id: '00000000-0000-4000-8000-000000000104', titleEn: 'Archived job', status: JobStatus.ARCHIVED });

describe('Jobs list — the actions each status offers', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('Draft: Edit, Publish, Copy, Delete · Open: Edit, Close, Copy · Closed: Edit, Reopen, Copy, Archive · Archived: Copy', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderList([draft, open, closed, archived]);
    expect(menuItemNames(await openRowActions(user, 'Draft job'))).toEqual(['Edit', 'Publish', 'Copy as new draft', 'Delete draft']);
    await user.keyboard('{Escape}');
    expect(menuItemNames(await openRowActions(user, 'Open job'))).toEqual(['Edit', 'Close job', 'Copy as new draft']);
    await user.keyboard('{Escape}');
    // Archive is destructive (read-only for good): after the divider.
    expect(menuItemNames(await openRowActions(user, 'Closed job'))).toEqual(['Edit', 'Reopen', 'Copy as new draft', 'Archive']);
    await user.keyboard('{Escape}');
    expect(menuItemNames(await openRowActions(user, 'Archived job'))).toEqual(['Copy as new draft']);
  });

  it('an action that applies but can’t run yet is disabled with its reason — never a button that refuses on click', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    // What the API says is missing (its `publishMissing`), the description included.
    const incomplete = listItem({
      id: '00000000-0000-4000-8000-000000000105',
      titleEn: 'Incomplete',
      titleAr: '',
      department: null,
      publishable: false,
      publishMissing: ['titleAr', 'departmentId', 'description'],
    });
    const busy = listItem({ ...closed, id: '00000000-0000-4000-8000-000000000106', titleEn: 'Busy job', applications: counts({ NEW: 2, INTERVIEW: 1 }) });
    const hires = listItem({ ...closed, id: '00000000-0000-4000-8000-000000000107', titleEn: 'Hired job', applications: counts({ HIRED: 2 }), hiredWithoutEmployee: 1 });
    renderList([incomplete, busy, hires]);

    const menu = await openRowActions(user, 'Incomplete');
    const publishItem = within(menu).getByRole('menuitem', { name: /Publish/ });
    expect(publishItem.getAttribute('data-disabled')).not.toBeNull();
    expect(
      within(publishItem).getByText('Still missing: Title in Arabic, Department, A description (English or Arabic). Edit it to fill them in.'),
    ).toBeTruthy();
    await user.keyboard('{Escape}');

    const busyMenu = await openRowActions(user, 'Busy job');
    const archiveItem = within(busyMenu).getByRole('menuitem', { name: /Archive/ });
    expect(archiveItem.getAttribute('data-disabled')).not.toBeNull();
    expect(within(archiveItem).getByText('3 applications are still in progress — decide them first')).toBeTruthy();
    await user.keyboard('{Escape}');

    // G-1: a hire without an employee record holds Archive too, said before any click.
    const hiresItem = within(await openRowActions(user, 'Hired job')).getByRole('menuitem', { name: /Archive/ });
    expect(hiresItem.getAttribute('data-disabled')).not.toBeNull();
    expect(within(hiresItem).getByText('1 hire without an employee record — create it first')).toBeTruthy();
  });

  it('a draft whose deadline has passed waits to be published, with the reason', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderList([listItem({ titleEn: 'Late draft', deadline: '2027-01-10', publishable: false })]);
    const item = within(await openRowActions(user, 'Late draft')).getByRole('menuitem', { name: /Publish/ });
    expect(item.getAttribute('data-disabled')).not.toBeNull();
    expect(within(item).getByText('The deadline has passed — pick a new one first (Edit).')).toBeTruthy();
  });

  it('without recruitment.jobs.manage: no New job and no actions — the stage head and the principal only read', () => {
    renderList([draft, open], sessionWithout('recruitment.jobs.manage'));
    expect(screen.queryByRole('link', { name: 'New job' })).toBeNull();
    expect(screen.queryAllByRole('button', { name: /^Actions for/ })).toHaveLength(0);
    // The title opens the job's page (to read it), never the form.
    expect(screen.getAllByRole('link', { name: 'Open job' })[0]?.getAttribute('href')).toBe(`/en/recruitment/jobs/${open.id}`);
  });

  it('the filters show only to whoever may read their lists (a stage head has stages, not HR’s departments)', () => {
    renderList([open], sessionWith('recruitment.jobs.view', 'core.stages.view'));
    expect(screen.getByRole('combobox', { name: 'Status' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Stage' })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Department' })).toBeNull();
  });
});

describe('Jobs list — the URL', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('the order is the API’s sort, kept in the URL; a title order follows the page’s language', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderList([open]);
    await user.click(screen.getByRole('combobox', { name: 'Order' }));
    await user.click(await screen.findByRole('option', { name: 'Nearest deadline' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en/recruitment/jobs?sort=deadline', { scroll: false }));
    cleanup();
    renderRecruitment(<JobsList basePath="/ar/recruitment/jobs" query={{ ...query, sort: 'title_en' }} today={TODAY} rows={[open]} total={1} />, {
      locale: 'ar',
    });
    expect(screen.getByRole('combobox', { name: 'الترتيب' }).textContent).toContain('العنوان (أ–ي)');
  });

  it('the search box follows the URL’s search on Back and Forward', () => {
    const view = renderList([open]);
    const box = () => screen.getByLabelText('Search jobs') as HTMLInputElement;
    expect(box().value).toBe('');
    view.rerender(
      <RecruitmentI18n locale="en">
        <JobsList basePath="/en/recruitment/jobs" query={{ ...query, search: 'maths' }} today={TODAY} rows={[open]} total={1} />
      </RecruitmentI18n>,
    );
    expect(box().value).toBe('maths');
    view.rerender(
      <RecruitmentI18n locale="en">
        <JobsList basePath="/en/recruitment/jobs" query={query} today={TODAY} rows={[open]} total={1} />
      </RecruitmentI18n>,
    );
    expect(box().value).toBe('');
  });
});

describe('Jobs list — the deadline line', () => {
  afterEach(cleanup);

  it('days left turn red at 7 or fewer; an Open job past its deadline says so; a closed one says how it closed', () => {
    renderList([
      listItem({ id: '00000000-0000-4000-8000-000000000111', titleEn: 'Far', status: JobStatus.OPEN, deadline: '2027-01-31' }),
      listItem({ id: '00000000-0000-4000-8000-000000000112', titleEn: 'Soon', status: JobStatus.OPEN, deadline: '2027-01-18' }),
      listItem({ id: '00000000-0000-4000-8000-000000000113', titleEn: 'Today', status: JobStatus.OPEN, deadline: TODAY }),
      listItem({ id: '00000000-0000-4000-8000-000000000114', titleEn: 'Past', status: JobStatus.OPEN, deadline: '2027-01-10' }),
      listItem({ id: '00000000-0000-4000-8000-000000000115', titleEn: 'None', status: JobStatus.OPEN, deadline: null }),
      closed,
    ]);
    const sub = (text: string) => screen.getAllByText(text)[0]!;
    expect(sub('20 days left').className).not.toContain('text-destructive-ink');
    expect(sub('7 days left').className).toContain('text-destructive-ink');
    expect(sub('Last day today').className).toContain('text-destructive-ink');
    expect(sub('Deadline passed').className).toContain('text-destructive-ink');
    expect(screen.getAllByText('Open until closed by hand').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Closed at the deadline').length).toBeGreaterThan(0);
  });
});

describe('Jobs list — writes', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('Close confirms first; a stale one names who changed the job and when, and Reload shows it as it is now', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    close.mockResolvedValue({
      success: false,
      status: 409,
      error: 'JOB_STATUS_CHANGED',
      message: 'x',
      params: { status: 'CLOSED', by: 'Mona Khalil', at: '2027-01-11T12:15:00.000Z' },
    } as Awaited<ReturnType<typeof CLOSE_JOB>>);
    renderList([open]);
    await user.click(within(await openRowActions(user, 'Open job')).getByRole('menuitem', { name: 'Close job' }));
    const dialog = await screen.findByRole('dialog', { name: 'Close “Open job”?' });
    expect(close).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Close job' }));
    await waitFor(() => expect(close).toHaveBeenCalledWith(open.id));
    const notice = await screen.findByTestId('job-stale');
    expect(notice.textContent).toMatch(/Mona Khalil changed this job to Closed on 11 Jan 2027, 2:15\sPM, so that action no longer applies\./);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(within(notice).getByRole('button', { name: 'Reload' }));
    expect(refresh).toHaveBeenCalled();
  });

  it('Publish of a draft the list said was ready, refused because a colleague emptied it since: the dialog closes and the notice offers Reload', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    publish.mockResolvedValue({
      success: false,
      status: 400,
      error: 'VALIDATION_FAILED',
      message: 'Some fields are invalid.',
      details: ['descriptionEn: A description in at least one language'],
    } as Awaited<ReturnType<typeof PUBLISH_JOB>>);
    renderList([draft]);
    await user.click(within(await openRowActions(user, 'Draft job')).getByRole('menuitem', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog', { name: 'Publish “Draft job”?' });
    expect(within(dialog).getByText(/until the end of 31 Jan 2027/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    const notice = await screen.findByTestId('job-stale');
    expect(notice.textContent).toMatch(/This job was changed since you opened it, so that action no longer applies\./);
    // Never a Confirm left to be pressed again.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('every concurrent refusal gets the notice: Delete of a draft a colleague published since says so, generically, with its reason', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    remove.mockResolvedValue({
      success: false,
      status: 409,
      error: 'JOB_NOT_DRAFT',
      message: 'x',
    } as Awaited<ReturnType<typeof DELETE_JOB>>);
    renderList([draft]);
    await user.click(within(await openRowActions(user, 'Draft job')).getByRole('menuitem', { name: 'Delete draft' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete the draft “Draft job”?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete draft' }));
    const notice = await screen.findByTestId('job-stale');
    expect(notice.textContent).toMatch(
      /This job was changed since you opened it, so that action no longer applies\. Only a draft can be deleted\./,
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(notice).getByRole('button', { name: 'Reload' })).toBeTruthy();
  });

  it('Reopen asks for the deadline: a past one is said under the field and nothing is sent; a new one reopens', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderList([closed]);
    await user.click(within(await openRowActions(user, 'Closed job')).getByRole('menuitem', { name: 'Reopen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reopen “Closed job”' });
    expect(await within(dialog).findByText('The deadline has passed. Pick today or a later day, or clear it.')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Reopen' }));
    expect(reopen).not.toHaveBeenCalled();
    cleanup();

    reopen.mockResolvedValue(ok(listItem()) as Awaited<ReturnType<typeof REOPEN_JOB>>);
    const later = listItem({ ...closed, deadline: '2027-01-31' });
    renderList([later]);
    await user.click(within(await openRowActions(user, 'Closed job')).getByRole('menuitem', { name: 'Reopen' }));
    const second = await screen.findByRole('dialog', { name: 'Reopen “Closed job”' });
    await user.click(within(second).getByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(reopen).toHaveBeenCalledWith(closed.id, { deadline: '2027-01-31' }));
  });

  it('Copy as new draft makes the copy and opens its form', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    copy.mockResolvedValue(ok(listItem({ id: '00000000-0000-4000-8000-000000000199' })) as Awaited<ReturnType<typeof COPY_JOB>>);
    renderList([archived]);
    await user.click(within(await openRowActions(user, 'Archived job')).getByRole('menuitem', { name: 'Copy as new draft' }));
    await waitFor(() => expect(copy).toHaveBeenCalledWith(archived.id));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en/recruitment/jobs/00000000-0000-4000-8000-000000000199/edit'));
  });

  it('Reject the remaining 3: one call with the count shown and the reason, then the job archives', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    rejectRemaining.mockResolvedValue(ok({ rejected: 3 }) as Awaited<ReturnType<typeof REJECT_REMAINING_APPLICATIONS>>);
    archive.mockResolvedValue(ok(closed) as unknown as Awaited<ReturnType<typeof ARCHIVE_JOB>>);
    const busy = listItem({ ...closed, applications: counts({ NEW: 2, OFFER: 1 }) });
    renderList([busy]);
    await user.click(within(await openRowActions(user, 'Closed job')).getByRole('menuitem', { name: 'Reject the remaining 3' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject the remaining 3 and archive “Closed job”?' });
    await user.click(within(dialog).getByRole('button', { name: 'Reject and archive' }));
    await waitFor(() => expect(rejectRemaining).toHaveBeenCalledWith(busy.id, { expectedCount: 3, reason: 'POSITION_FILLED', note: null }));
    await waitFor(() => expect(archive).toHaveBeenCalledWith(busy.id));
    expect(refresh).toHaveBeenCalled();
  });

  it('Reject the remaining when the count changed: nothing rejected, the fresh count said in the dialog, no archive', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    rejectRemaining.mockResolvedValue({
      success: false,
      status: 409,
      error: 'APPLICATIONS_COUNT_CHANGED',
      message: 'x',
      params: { count: 4 },
    } as Awaited<ReturnType<typeof REJECT_REMAINING_APPLICATIONS>>);
    const busy = listItem({ ...closed, applications: counts({ NEW: 3 }) });
    renderList([busy]);
    await user.click(within(await openRowActions(user, 'Closed job')).getByRole('menuitem', { name: 'Reject the remaining 3' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject the remaining 3 and archive “Closed job”?' });
    await user.click(within(dialog).getByRole('button', { name: 'Reject and archive' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      'Nothing was rejected: 4 applications are in progress now, not the number shown.',
    );
    expect(archive).not.toHaveBeenCalled();
  });
});

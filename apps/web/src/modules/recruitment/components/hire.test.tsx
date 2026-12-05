// @vitest-environment jsdom
import '@/test/dom-polyfills';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
const refresh = vi.fn();
const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh, replace, prefetch: vi.fn() }),
  usePathname: () => '/en/recruitment/applications/x',
  redirect: vi.fn(),
}));
vi.mock('next/link', async () => ({ default: (await import('../test/fixtures')).MockLink }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../apis', () => ({
  ADD_APPLICATION_NOTE: vi.fn(),
  DELETE_APPLICATION_NOW: vi.fn(),
  MOVE_APPLICATION: vi.fn(),
  RATE_APPLICATION: vi.fn(),
  REJECT_APPLICATION: vi.fn(),
  REOPEN_APPLICATION: vi.fn(),
  WITHDRAW_APPLICATION: vi.fn(),
  BULK_REJECT_APPLICATIONS: vi.fn(),
  CREATE_EMPLOYEE_FROM_APPLICATION: vi.fn(),
  LINK_APPLICATION_EMPLOYEE: vi.fn(),
}));
// HR's form is HR's (its own tests): here only what recruitment hands it.
const form = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock('@/modules/hr', () => ({
  EmployeeForm: (props: Record<string, unknown>) => {
    form.props = props;
    return <div data-testid="hr-form" />;
  },
  EmployeesI18n: ({ children }: { children: ReactNode }) => children,
  EmployeePageSkeleton: () => null,
  // HR's own employee list read (the Link picker asks it).
  GET_EMPLOYEES: vi.fn(),
}));

import {
  ApplicationStage,
  EmployeeStatus,
  JobStatus,
  WorkSystem,
  type Application,
  type ApplicationEmployee,
  type EmployeeDraft,
  type EmployeeSummary,
  type SessionUser,
} from '@school-erp/shared';
import { GET_EMPLOYEES, type EmployeeFormSource } from '@/modules/hr';
import { toast } from 'sonner';
import { sessionWithout } from '@/test/render';
import { CREATE_EMPLOYEE_FROM_APPLICATION, LINK_APPLICATION_EMPLOYEE } from '../apis';
import { application, ok, page, renderRecruitment } from '../test/fixtures';
import { ApplicationView } from './application-page';
import { EmployeeFromApplication } from './hire';

const link = vi.mocked(LINK_APPLICATION_EMPLOYEE);
const linkable = vi.mocked(GET_EMPLOYEES);
const createFrom = vi.mocked(CREATE_EMPLOYEE_FROM_APPLICATION);

const MONA: ApplicationEmployee = { id: 'e-0123', code: 'EMP-0123', nameEn: 'Mona Ahmed', nameAr: 'منى أحمد', status: EmployeeStatus.ACTIVE };

/** APP-0012, Hired with no employee record: Create employee record applies (G-2), Back to offer too. */
function hired(overrides: Partial<Application> = {}): Application {
  return application({
    stage: ApplicationStage.HIRED,
    decidedAt: '2027-02-10T08:00:00.000Z',
    actions: { moves: [ApplicationStage.OFFER], reject: false, withdraw: false, reopen: false, deleteNow: false, createEmployee: true, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
    ...overrides,
  });
}

/** Linked: the API allows nothing more (Back to offer is refused, APPLICATION_HAS_EMPLOYEE). */
function linked(employee = MONA, overrides: Partial<Application> = {}): Application {
  return hired({
    employeeId: employee.id,
    employee,
    actions: { moves: [], reject: false, withdraw: false, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
    ...overrides,
  });
}

function renderPage(app: Application, session?: SessionUser | null) {
  return renderRecruitment(<ApplicationView app={app} recruitmentHref="/en/recruitment" />, { session });
}

const createLink = () => screen.queryByRole('link', { name: 'Create employee record' });
const createButton = () => screen.queryByRole('button', { name: 'Create employee record' });
const linkButton = () => screen.queryByRole('button', { name: 'Link an existing employee' });

function summary(id: string, code: string, nameEn: string, nameAr: string): EmployeeSummary {
  return {
    id,
    code,
    nameEn,
    nameAr,
    department: { id: 'd-1', nameEn: 'Mathematics', nameAr: 'الرياضيات' },
    stage: { id: 's-1', nameEn: 'Primary', nameAr: 'الابتدائي' },
    otherStages: [],
    jobTitle: { id: 'j-1', nameEn: 'Teacher', nameAr: 'معلم' },
    workSystem: WorkSystem.FULL_TIME,
    basicSalary: null,
    salaryVisible: false,
    status: EmployeeStatus.INACTIVE,
    photoUrl: null,
    gender: 'FEMALE',
  } as unknown as EmployeeSummary;
}

describe('Hired → employee — Create employee record: who sees it', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('a hired application with no record: "not created yet", Create employee record (to the form) and Link an existing employee', () => {
    const app = hired();
    renderPage(app);
    const hire = screen.getByTestId('hire');
    expect(hire.textContent).toContain('Hired — employee record not created yet');
    expect(createLink()?.getAttribute('href')).toBe(`/en/recruitment/applications/${app.id}/employee`);
    expect((linkButton() as HTMLButtonElement).disabled).toBe(false);
    // Back to offer still applies until a record exists.
    expect((within(screen.getByTestId('stage-actions')).getByRole('button', { name: 'Back to offer' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('hidden without HR’s create key, or without the salary key (HR’s create needs every salary, R7); Link stays', () => {
    renderPage(hired(), sessionWithout('hr.employees.create'));
    expect(createLink()).toBeNull();
    expect(createButton()).toBeNull();
    expect(linkButton()).toBeTruthy();
    cleanup();
    renderPage(hired(), sessionWithout('hr.employees.view_salary'));
    expect(createLink()).toBeNull();
    expect(createButton()).toBeNull();
  });

  it('scenario 27 — a recruiter with manage but neither HR key sees neither; without manage, nothing but the line', () => {
    renderPage(hired(), sessionWithout('hr.employees.create', 'hr.employees.view'));
    expect(createLink()).toBeNull();
    expect(linkButton()).toBeNull();
    expect(screen.getByTestId('hire').textContent).toContain('Hired — employee record not created yet');
    cleanup();
    renderPage(hired(), sessionWithout('recruitment.applications.manage'));
    expect(createLink()).toBeNull();
    expect(linkButton()).toBeNull();
    expect(screen.getByText('Hired — employee record not created yet')).toBeTruthy();
  });

  it('follows actions.createEmployee: an archived job’s hired application greys both, with the reason (G-1)', () => {
    renderPage(
      hired({
        job: { ...application().job, status: JobStatus.ARCHIVED },
        actions: { moves: [], reject: false, withdraw: false, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
      }),
    );
    expect(createLink()).toBeNull();
    expect((createButton() as HTMLButtonElement).disabled).toBe(true);
    expect((linkButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText('The job is archived — its applications are read-only.').length).toBeGreaterThan(0);
  });

  it('not on an application that isn’t hired', () => {
    renderPage(application());
    expect(screen.queryByTestId('hire')).toBeNull();
    expect(createLink()).toBeNull();
  });
});

describe('Hired → employee — the linked employee line', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('active: "EMP-0123 · Mona Ahmed", a link to the employee, Active; no Create; Back to offer greyed with its reason', () => {
    renderPage(linked());
    const record = screen.getByTestId('employee-record');
    expect(within(record).getByRole('link', { name: 'EMP-0123 · Mona Ahmed' }).getAttribute('href')).toBe('/en/employees/e-0123');
    expect(record.textContent).toContain('Active');
    expect(screen.queryByTestId('hire')).toBeNull();
    expect(createLink()).toBeNull();
    expect((within(screen.getByTestId('stage-actions')).getByRole('button', { name: 'Back to offer' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Its employee record exists, so it can’t go back to offer.')).toBeTruthy();
  });

  it('inactive (the employee has left): Inactive; in Arabic, the Arabic name', () => {
    renderPage(linked({ ...MONA, status: EmployeeStatus.INACTIVE }));
    expect(screen.getByTestId('employee-record').textContent).toContain('Inactive');
    cleanup();
    renderRecruitment(<ApplicationView app={linked({ ...MONA, status: EmployeeStatus.INACTIVE })} recruitmentHref="/ar/recruitment" />, { locale: 'ar' });
    const record = screen.getByTestId('employee-record');
    expect(within(record).getByRole('link').textContent).toBe('EMP-0123 · منى أحمد');
    expect(record.textContent).toContain('غير نشط');
  });

  it('a plain line, not a link, for someone who may not open employees', () => {
    renderPage(linked(), sessionWithout('hr.employees.view'));
    const record = screen.getByTestId('employee-record');
    expect(within(record).queryByRole('link')).toBeNull();
    expect(record.textContent).toContain('EMP-0123 · Mona Ahmed');
  });
});

describe('Hired → employee — Link an existing employee (G-24)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    linkable.mockImplementation((async ({ search }: { search?: string } = {}) =>
      page(
        [summary('e-0200', 'EMP-0200', 'Hany Adel', 'هاني عادل'), summary('e-0201', 'EMP-0201', 'Sara Nabil', 'سارة نبيل')].filter(
          (e) => !search || e.nameEn.includes(search) || e.code.includes(search),
        ),
      )) as never);
  });
  afterEach(cleanup);

  it('the picker asks HR’s list for each typed search (one page, never filtered here); Link sends the chosen employee', async () => {
    const user = userEvent.setup();
    const app = hired();
    link.mockResolvedValue(ok(linked()) as never);
    renderPage(app);
    await user.click(linkButton()!);
    const dialog = await screen.findByRole('dialog', { name: 'Link an existing employee to APP-0012' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Employee' }));
    await waitFor(() => expect(linkable).toHaveBeenCalledWith({ search: '', limit: 20 }));
    await user.keyboard('Sara');
    await waitFor(() => expect(linkable).toHaveBeenLastCalledWith({ search: 'Sara', limit: 20 }));
    await waitFor(() => expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual(['EMP-0201 · Sara Nabil · Mathematics']));
    await user.keyboard('{Enter}');
    await user.click(within(dialog).getByRole('button', { name: 'Link employee' }));
    await waitFor(() => expect(link).toHaveBeenCalledWith(app.id, 'e-0201'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(refresh).toHaveBeenCalled();
  });

  it('nothing chosen: says so and sends nothing; an employee linked elsewhere is said in the dialog', async () => {
    const user = userEvent.setup();
    link.mockResolvedValue({ success: false, status: 409, error: 'EMPLOYEE_LINKED_TO_APPLICATION', message: 'x' } as never);
    renderPage(hired());
    await user.click(linkButton()!);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Link employee' }));
    expect(within(dialog).getByText('Choose the employee to link.')).toBeTruthy();
    expect(link).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('combobox', { name: 'Employee' }));
    await waitFor(() => expect(within(screen.getByRole('listbox')).getAllByRole('option').length).toBe(2));
    await user.keyboard('{Enter}');
    await user.click(within(dialog).getByRole('button', { name: 'Link employee' }));
    expect(await within(dialog).findByText('This employee is already linked to another application.')).toBeTruthy();
  });

  it('stale — someone linked it meanwhile (409 APPLICATION_ALREADY_LINKED): the dialog closes, the notice says who, with Reload', async () => {
    const user = userEvent.setup();
    link.mockResolvedValue({
      success: false,
      status: 409,
      error: 'APPLICATION_ALREADY_LINKED',
      message: 'x',
      data: { employee: { id: 'e-0200', code: 'EMP-0200', nameEn: 'Hany Adel', nameAr: 'هاني عادل', status: 'ACTIVE' } },
    } as never);
    renderPage(hired());
    await user.click(linkButton()!);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('combobox', { name: 'Employee' }));
    await waitFor(() => expect(within(screen.getByRole('listbox')).getAllByRole('option').length).toBe(2));
    await user.keyboard('{Enter}');
    await user.click(within(dialog).getByRole('button', { name: 'Link employee' }));
    const notice = await screen.findByTestId('job-stale');
    expect(notice.textContent).toContain('This application is already linked to EMP-0200 · Hany Adel');
    expect(within(notice).getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Hired → employee — the form in "from application" mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    form.props = null;
  });
  afterEach(cleanup);

  const draft = (overrides: Partial<EmployeeDraft> = {}): EmployeeDraft => ({
    applicationId: application().id,
    reference: 'APP-0012',
    nameEn: '',
    nameAr: 'منى أحمد',
    phone: '01005556667',
    email: 'mona.a@mail.com',
    nationalId: '29001011234567',
    stageId: 's-pri',
    otherStages: [],
    departmentId: 'd-math',
    jobTitleId: null,
    workSystem: WorkSystem.PART_TIME_4,
    ...overrides,
  });

  function renderFrom(d = draft()) {
    const app = hired({ fullName: 'منى أحمد' });
    renderRecruitment(
      <EmployeeFromApplication
        app={app}
        draft={d}
        selected={{ stage: { id: 's-pri', nameEn: 'Primary', nameAr: 'الابتدائي' }, department: { id: 'd-math', nameEn: 'Maths', nameAr: 'الرياضيات' }, jobTitle: null }}
        recruitmentHref="/en/recruitment"
        employeesHref="/en/employees"
        hasManagerCandidates
      />,
    );
    return { app, source: form.props!.source as EmployeeFormSource };
  }

  it('S26 — pre-filled from the draft: the Arabic name in its field (English empty), contacts, stage, department, work system; no job title (G-3); the hire-date note', () => {
    const { app, source } = renderFrom();
    expect(source.values).toEqual({
      nameEn: '',
      nameAr: 'منى أحمد',
      phone: '01005556667',
      email: 'mona.a@mail.com',
      nationalId: '29001011234567',
      stageId: 's-pri',
      otherStages: [],
      departmentId: 'd-math',
      jobTitleId: '',
      workSystem: WorkSystem.PART_TIME_4,
    });
    expect(source.doneHref).toBe(`/en/recruitment/applications/${app.id}`);
    expect(source.cancelHref).toBe(`/en/recruitment/applications/${app.id}`);
    expect(form.props!.fieldHints).toEqual({ hireDate: 'Can’t be in the future. Someone who starts later gets their record on or after their first day.' });
    expect(form.props!.basePath).toBe('/en/employees');
  });

  it('saves through the application’s endpoint, answering the new employee’s id', async () => {
    const { app, source } = renderFrom();
    createFrom.mockResolvedValue(ok(linked()) as never);
    const res = await source.save({ nameEn: 'Mona Ahmed' } as never);
    expect(createFrom).toHaveBeenCalledWith(app.id, { nameEn: 'Mona Ahmed' });
    expect(res).toMatchObject({ success: true, data: { id: 'e-0123' } });
  });

  it('a save that answers without the employee is an error, not a silent success', async () => {
    const { source } = renderFrom();
    createFrom.mockResolvedValue(ok(hired()) as never);
    const res = await source.save({ nameEn: 'Mona Ahmed' } as never);
    expect(res).toMatchObject({ success: false });
    expect((res as { message: string }).message).toBe('The employee may have been saved, but the application doesn’t show it. Reload the application to check.');
  });

  it('G-24 — a national ID that names its holder: "belongs to EMP-0123 · Mona Ahmed (inactive)" and Link this employee instead', async () => {
    const user = userEvent.setup();
    const { app, source } = renderFrom();
    const holder = { ...MONA, status: EmployeeStatus.INACTIVE };
    const node = source.refusal!({ error: 'DUPLICATE_NATIONAL_ID', message: 'x', data: { employee: holder } });
    expect(node).toBeTruthy();
    renderRecruitment(<>{node}</>);
    const box = screen.getByTestId('duplicate-national-id');
    expect(box.textContent).toContain('This national ID belongs to EMP-0123 · Mona Ahmed (inactive).');
    link.mockResolvedValue(ok(linked(holder)) as never);
    await user.click(within(box).getByRole('button', { name: 'Link this employee instead' }));
    await waitFor(() => expect(link).toHaveBeenCalledWith(app.id, 'e-0123'));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/en/recruitment/applications/${app.id}`));
  });

  it('without the holder (one the user may not view), HR’s usual message: the source leaves it to the form', () => {
    const { source } = renderFrom();
    expect(source.refusal!({ error: 'DUPLICATE_NATIONAL_ID', message: 'x' })).toBeNull();
    expect(source.refusal!({ error: 'VALIDATION_ERROR', message: 'x' })).toBeNull();
  });

  it('stale — already linked meanwhile: who it is now, with Reload back to the application', async () => {
    const user = userEvent.setup();
    const { app, source } = renderFrom();
    const node = source.refusal!({ error: 'APPLICATION_ALREADY_LINKED', message: 'x', data: { employee: { ...MONA, code: 'EMP-0124' } } });
    renderRecruitment(<>{node}</>);
    const notice = screen.getByTestId('job-stale');
    expect(notice.textContent).toContain('This application is already linked to EMP-0124 · Mona Ahmed');
    await user.click(within(notice).getByRole('button', { name: 'Reload' }));
    expect(push).toHaveBeenCalledWith(`/en/recruitment/applications/${app.id}`);
  });
});

describe('Hired → employee — back from a form that couldn’t open', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    window.history.replaceState(null, '', '/');
  });

  it.each([
    ['APPLICATION_ALREADY_LINKED', 'An employee record was already created or linked for this application.'],
    ['APPLICATION_NOT_HIRED', 'This application is no longer hired, so it can’t get an employee record.'],
    ['JOB_ARCHIVED', 'This job is archived, so its applications can’t get an employee record.'],
  ])('the draft’s %s: a toast says why, once, and the address loses the reason', (code, text) => {
    window.history.replaceState(null, '', `/en/recruitment/applications/x?employeeForm=${code}`);
    renderPage(linked());
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith(text);
    expect(replace).toHaveBeenCalledWith('/en/recruitment/applications/x', { scroll: false });
  });

  it('no reason, no toast', () => {
    renderPage(hired());
    expect(toast.info).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});

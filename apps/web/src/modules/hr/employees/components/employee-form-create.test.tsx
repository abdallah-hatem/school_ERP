// @vitest-environment jsdom
import '@/test/dom-polyfills';
import { cleanup, screen, waitFor } from '@testing-library/react';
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
  CREATE_EMPLOYEE: vi.fn(),
  UPDATE_EMPLOYEE: vi.fn(),
  GET_DEPARTMENTS: vi.fn(),
  GET_STAGES: vi.fn(),
  GET_JOB_TITLES: vi.fn(),
  GET_EMPLOYEE_GRADES: vi.fn(),
  GET_MANAGER_OPTIONS: vi.fn(),
}));
// A new employee's form that starts complete (every §3 field valid), so Save goes straight to the API.
vi.mock('../lib/employee-form', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/employee-form')>();
  const { employee } = await import('../test/fixtures');
  return { ...actual, emptyEmployeeForm: () => ({ ...actual.employeeToForm(employee), managerId: '__none__' }) };
});

import { CREATE_EMPLOYEE, GET_DEPARTMENTS, GET_EMPLOYEE_GRADES, GET_JOB_TITLES, GET_MANAGER_OPTIONS, GET_STAGES } from '../apis';
import { departments, employee, grades, jobTitles, renderEmployees, stages } from '../test/fixtures';
import { EmployeeForm } from './employee-form';

/*
 * HR's own Add employee page (no `source`): Save goes through HR's create and opens the new
 * employee; a 403 (adding needs every salary) reads as a translated line, not the API's English.
 */

const page = <T,>(data: T[]) => ({ success: true as const, status: 200, data, meta: { total: data.length, page: 1, limit: 20 } });
const create = vi.mocked(CREATE_EMPLOYEE);

function renderAdd(locale: 'en' | 'ar' = 'en') {
  vi.mocked(GET_DEPARTMENTS).mockResolvedValue(page(departments) as never);
  vi.mocked(GET_STAGES).mockResolvedValue(page(stages) as never);
  vi.mocked(GET_JOB_TITLES).mockResolvedValue(page(jobTitles) as never);
  vi.mocked(GET_EMPLOYEE_GRADES).mockResolvedValue(page(grades) as never);
  vi.mocked(GET_MANAGER_OPTIONS).mockResolvedValue(page([]) as never);
  return renderEmployees(<EmployeeForm basePath={`/${locale}/employees`} />, locale);
}

describe('EmployeeForm — HR’s own Add employee (no source)', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('Save goes through CREATE_EMPLOYEE and opens /employees/:id', async () => {
    const user = userEvent.setup();
    create.mockResolvedValue({ success: true, status: 201, data: { ...employee, id: 'e-new' } } as never);
    renderAdd();
    await user.click(screen.getByRole('button', { name: 'Save employee' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toMatchObject({ nameEn: employee.nameEn, nationalId: employee.nationalId });
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en/employees/e-new'));
  });

  it('a 403 reads as the translated "every salary" line (EN, AR), never the API’s English', async () => {
    const user = userEvent.setup();
    const forbidden = { success: false, status: 403, error: 'FORBIDDEN', message: 'Forbidden resource' };
    create.mockResolvedValue(forbidden as never);
    renderAdd();
    await user.click(screen.getByRole('button', { name: 'Save employee' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Only someone who can see every salary can add employees.');
    expect(screen.queryByText('Forbidden resource')).toBeNull();
    expect(push).not.toHaveBeenCalled();
    cleanup();

    renderAdd('ar');
    await user.click(screen.getByRole('button', { name: 'حفظ الموظف' }));
    expect((await screen.findByRole('alert')).textContent).toContain('لا يضيف الموظفين إلا من يمكنه رؤية كل الرواتب.');
  });
});

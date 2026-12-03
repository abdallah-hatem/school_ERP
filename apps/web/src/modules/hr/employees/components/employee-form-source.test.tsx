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

import type { ApiResult } from '@/lib/types';
import { CREATE_EMPLOYEE, GET_DEPARTMENTS, GET_EMPLOYEE_GRADES, GET_JOB_TITLES, GET_MANAGER_OPTIONS, GET_STAGES } from '../apis';
import { employeeToForm } from '../lib/employee-form';
import { departments, employee, grades, jobTitles, renderEmployees, stages } from '../test/fixtures';
import { EmployeeForm, type EmployeeFormSource } from './employee-form';

const page = <T,>(data: T[]) => ({ success: true as const, status: 200, data, meta: { total: data.length, page: 1, limit: 20 } });

/*
 * The form in another module's "add" mode (`source`, plan T12 — recruitment's Create employee
 * record): pre-filled, saved through the source's own endpoint with HR's request body, then to the
 * source's page; a refusal the source shows its own way, or the form's usual one.
 */

// A complete new employee (every §3 field valid), as a source could pre-fill it.
const complete = { ...employeeToForm(employee), managerId: '__none__' };

function renderSource(source: Partial<EmployeeFormSource> & Pick<EmployeeFormSource, 'save'>, fieldHints?: { hireDate?: string }) {
  vi.mocked(GET_DEPARTMENTS).mockResolvedValue(page(departments) as never);
  vi.mocked(GET_STAGES).mockResolvedValue(page(stages) as never);
  vi.mocked(GET_JOB_TITLES).mockResolvedValue(page(jobTitles) as never);
  vi.mocked(GET_EMPLOYEE_GRADES).mockResolvedValue(page(grades) as never);
  vi.mocked(GET_MANAGER_OPTIONS).mockResolvedValue(page([]) as never);
  return renderEmployees(
    <EmployeeForm
      basePath="/en/employees"
      source={{
        values: complete,
        selected: { stage: employee.stage, department: employee.department, jobTitle: employee.jobTitle },
        doneHref: '/en/recruitment/applications/a-1',
        cancelHref: '/en/recruitment/applications/a-1',
        ...source,
      }}
      fieldHints={fieldHints}
    />,
  );
}

describe('EmployeeForm — another module’s add mode (source)', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('opens with the source’s values, its pickers named, the field note, and Cancel back to the source', () => {
    renderSource({ save: vi.fn() }, { hireDate: 'Can’t be in the future.' });
    expect((screen.getByRole('textbox', { name: /Full name in English/ }) as HTMLInputElement).value).toBe(employee.nameEn);
    expect(screen.getByRole('combobox', { name: /Main stage/ }).textContent).toContain('Primary');
    expect(screen.getByRole('combobox', { name: /Job title/ }).textContent).toContain('Teacher');
    expect(screen.getByText('Can’t be in the future.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe('/en/recruitment/applications/a-1');
  });

  it('Save sends HR’s request body to the source’s endpoint — never HR’s create — then opens the source’s page', async () => {
    const user = userEvent.setup();
    const save = vi.fn<EmployeeFormSource['save']>(async () => ({ success: true, status: 201, data: { id: 'e-new' } }));
    renderSource({ save });
    await user.click(screen.getByRole('button', { name: 'Save employee' }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0]).toMatchObject({ nameEn: employee.nameEn, nameAr: employee.nameAr, nationalId: employee.nationalId, stageId: 's-pri' });
    expect(CREATE_EMPLOYEE).not.toHaveBeenCalled();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en/recruitment/applications/a-1'));
  });

  it('a refusal the source shows itself replaces the form’s line; one it leaves lands on its field', async () => {
    const user = userEvent.setup();
    const refused = { success: false as const, status: 409, error: 'DUPLICATE_NATIONAL_ID', message: 'dup', data: { employee: { id: 'e-9' } } };
    const save = vi.fn(async (): Promise<ApiResult<{ id: string }>> => refused);
    const refusal = vi.fn((res: { data?: unknown }) => ((res.data as { employee?: unknown } | undefined)?.employee ? <p>Belongs to EMP-0009</p> : null));
    renderSource({ save, refusal });
    await user.click(screen.getByRole('button', { name: 'Save employee' }));
    expect(await screen.findByText('Belongs to EMP-0009')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /National ID/ }).getAttribute('aria-invalid')).not.toBe('true');
    expect(push).not.toHaveBeenCalled();

    // Without the holder, the source leaves it: HR's own message under the field.
    save.mockResolvedValueOnce({ ...refused, data: undefined });
    await user.click(screen.getByRole('button', { name: 'Save employee' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: /National ID/ }).getAttribute('aria-invalid')).toBe('true'));
    expect(screen.getByText('Another employee already has this national ID.')).toBeTruthy();
    expect(screen.queryByText('Belongs to EMP-0009')).toBeNull();
  });
});

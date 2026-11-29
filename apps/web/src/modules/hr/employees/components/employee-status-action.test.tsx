// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schoolDayOf } from '@school-erp/shared';
import { formatDate } from '@/shared/lib/format';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh, replace: vi.fn(), prefetch: vi.fn() }),
  redirect: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../apis', () => ({ DEACTIVATE_EMPLOYEE: vi.fn(), REACTIVATE_EMPLOYEE: vi.fn() }));

import { DEACTIVATE_EMPLOYEE, REACTIVATE_EMPLOYEE } from '../apis';
import { employee, renderEmployees } from '../test/fixtures';
import { EmployeeStatusAction } from './employee-status-action';

const deactivate = vi.mocked(DEACTIVATE_EMPLOYEE);
const reactivate = vi.mocked(REACTIVATE_EMPLOYEE);

describe('EmployeeStatusAction', () => {
  beforeEach(() => {
    refresh.mockReset();
    deactivate.mockReset();
    reactivate.mockReset();
  });
  afterEach(cleanup);

  it('deactivates only after confirming, once, with the last working day (default today), then refreshes the profile', async () => {
    const user = userEvent.setup();
    deactivate.mockResolvedValue({ success: true, status: 200, data: { ...employee, status: 'INACTIVE' } } as never);
    renderEmployees(<EmployeeStatusAction employee={employee} />);

    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    expect(deactivate).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate Mona Khalil?' });
    // The last working day field, filled with today (the school's day), shown with formatDate.
    const today = schoolDayOf(new Date());
    expect(within(dialog).getByRole('button', { name: /Last working day/ }).textContent).toContain(formatDate(today, 'en'));
    await user.dblClick(within(dialog).getByRole('button', { name: 'Deactivate' }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(deactivate).toHaveBeenCalledTimes(1);
    expect(deactivate).toHaveBeenCalledWith('e-mona', today);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a refused day (an approved month) stays in the dialog with the reason, in Arabic', async () => {
    const user = userEvent.setup();
    deactivate.mockResolvedValue({
      success: false,
      status: 409,
      error: 'DEACTIVATION_MONTH_LOCKED',
      params: { month: '2026-05' },
      message: 'locked',
    } as never);
    renderEmployees(<EmployeeStatusAction employee={employee} />, 'ar');

    await user.click(screen.getByRole('button', { name: 'إيقاف' }));
    const dialog = await screen.findByRole('dialog', { name: 'إيقاف منى خليل؟' });
    expect(within(dialog).getByRole('button', { name: /آخر يوم عمل/ })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'إيقاف' }));

    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(within(dialog).getByRole('alert').textContent).toContain('معتمدة');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('draws Deactivate as destructive for an active employee and Reactivate as positive for an inactive one', () => {
    const { unmount } = renderEmployees(<EmployeeStatusAction employee={employee} />);
    expect(screen.getByRole('button', { name: 'Deactivate' }).dataset.variant).toBe('destructive-outline');
    unmount();
    renderEmployees(<EmployeeStatusAction employee={{ ...employee, status: 'INACTIVE' }} />);
    expect(screen.getByRole('button', { name: 'Reactivate' }).dataset.variant).toBe('success-soft');
  });

  it('keeps the dialog open when the request fails', async () => {
    const user = userEvent.setup();
    reactivate.mockResolvedValue({ success: false, status: 500, message: 'Server error' } as never);
    renderEmployees(<EmployeeStatusAction employee={{ ...employee, status: 'INACTIVE' }} />, 'ar');

    await user.click(screen.getByRole('button', { name: 'إعادة تفعيل' }));
    const dialog = await screen.findByRole('dialog', { name: 'إعادة تفعيل منى خليل؟' });
    await user.click(within(dialog).getByRole('button', { name: 'إعادة تفعيل' }));

    await waitFor(() => expect(reactivate).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});

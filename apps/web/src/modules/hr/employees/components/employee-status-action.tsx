'use client';

import { EmployeeStatus, schoolDayOf, type Employee } from '@school-erp/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { StatusChangeButton } from '@/shared/components/ui/status-change-button';
import { callApi } from '@/lib/callApi';
import { localName } from '@/shared/lib/i18n';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { DEACTIVATE_EMPLOYEE, REACTIVATE_EMPLOYEE } from '../apis';
import { LastWorkingDayDialog } from './last-working-day-dialog';

/**
 * Deactivate (an active employee, with their last working day — §3, lead 2026-11-29) or reactivate
 * (an inactive one), each behind a confirmation. The record is never deleted (§3); the dialog stays
 * open if the request fails.
 */
export function EmployeeStatusAction({
  employee,
}: {
  employee: Pick<Employee, 'id' | 'nameEn' | 'nameAr' | 'status' | 'hireDate'>;
}) {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const active = employee.status === EmployeeStatus.ACTIVE;
  const name = localName(employee, locale);
  // The school's day, as the API checks it (§3: the last working day is on or before today).
  const today = schoolDayOf(new Date());

  async function reactivate() {
    const res = await callApi(REACTIVATE_EMPLOYEE(employee.id), {
      showSuccessToast: true,
      successMessage: t('employees.status.reactivated', { name }),
    });
    if (!res.success) return false;
    router.refresh();
    return true;
  }

  return (
    <>
      <StatusChangeButton change={active ? 'deactivate' : 'reactivate'} onClick={() => setOpen(true)}>
        {active ? t('employees.status.deactivate') : t('employees.status.reactivate')}
      </StatusChangeButton>
      {active ? (
        <LastWorkingDayDialog
          open={open}
          onOpenChange={setOpen}
          title={t('employees.status.deactivateTitle', { name })}
          description={t('employees.status.deactivateBody')}
          confirmLabel={t('employees.status.deactivate')}
          label={t('employees.status.lastWorkingDay')}
          hint={t('employees.status.lastWorkingDayHint')}
          placeholder={t('employees.status.datePlaceholder')}
          defaultDay={today < employee.hireDate ? employee.hireDate : today}
          min={employee.hireDate}
          today={today}
          successMessage={t('employees.status.deactivated', { name })}
          send={(day) => DEACTIVATE_EMPLOYEE(employee.id, day)}
          onDone={() => router.refresh()}
        />
      ) : (
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          tone="primary"
          title={t('employees.status.reactivateTitle', { name })}
          description={t('employees.status.reactivateBody')}
          confirmLabel={t('employees.status.reactivate')}
          onConfirm={reactivate}
        />
      )}
    </>
  );
}

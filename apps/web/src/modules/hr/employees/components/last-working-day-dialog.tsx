'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { IsoDate } from '@school-erp/shared';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { callApi } from '@/lib/callApi';
import type { ApiResult } from '@/lib/types';
import { DateField } from '@/shared/components/form/fields';
import { Form } from '@/shared/components/form/form';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/shared/components/ui/dialog';
import { apiErrorText } from '@/shared/lib/api-error';
import { useTranslation } from '@/shared/providers/i18n-provider';

const schema = z.object({
  day: z
    .string()
    .nullable()
    .refine((v) => Boolean(v), 'ui.form.required'),
});
type Values = z.input<typeof schema>;

export interface LastWorkingDayDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description: ReactNode;
  confirmLabel: string;
  /** The field's label, hint and placeholder (the caller's namespace: employees or contracts). */
  label: string;
  hint: string;
  placeholder: string;
  /** The day it opens on: today on the profile, the contract's last day from "To deactivate". */
  defaultDay: IsoDate;
  /** The earliest day (the hire date) when known; the latest is always today. */
  min?: IsoDate;
  today: IsoDate;
  successMessage: string;
  /** The write, with the chosen day. */
  send: (day: IsoDate) => Promise<ApiResult<unknown>>;
  onDone: () => void;
}

/**
 * Deactivating an employee (§3, lead 2026-11-29): the confirmation asks for their **last working
 * day** — on or before today, on or after the hire date. The API also refuses a day in a month whose
 * payroll is approved; its reason stays in the dialog.
 */
export function LastWorkingDayDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  label,
  hint,
  placeholder,
  defaultDay,
  min,
  today,
  successMessage,
  send,
  onDone,
}: LastWorkingDayDialogProps) {
  const { t, has, locale } = useTranslation();
  const formId = useId();
  const empty: Values = { day: defaultDay };
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: empty });
  // Each opening starts from the default day (a different employee or contract may have changed it).
  useEffect(() => {
    if (open) form.reset({ day: defaultDay });
  }, [open, defaultDay, form]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  function change(next: boolean) {
    if (busy) return;
    if (!next) {
      form.reset(empty);
      setError(null);
    }
    onOpenChange(next);
  }

  async function save(values: Values) {
    if (inFlight.current || !values.day) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await callApi(send(values.day), { showErrorToast: false, showSuccessToast: true, successMessage });
      if (res.unauthorized) return;
      if (res.success) {
        form.reset(empty);
        onOpenChange(false);
        onDone();
        return;
      }
      setError(apiErrorText(res, { t, has, locale }) || t('errors.INTERNAL_ERROR'));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        size="md"
        title={title}
        description={description}
        closeLabel={t('ui.dialog.close')}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="secondary" className="cursor-pointer" disabled={busy}>
                {t('ui.dialog.cancel')}
              </Button>
            </DialogClose>
            <Button type="submit" form={formId} variant="destructive" className="cursor-pointer" loading={busy}>
              {confirmLabel}
            </Button>
          </>
        }
      >
        <Form id={formId} onSubmit={(e) => void form.handleSubmit(save)(e)}>
          <DateField
            control={form.control}
            name="day"
            label={label}
            hint={hint}
            placeholder={placeholder}
            min={min}
            max={today}
            required
            disabled={busy}
          />
          {error ? (
            <p role="alert" className="rounded-xl bg-destructive-soft px-3.5 py-2.5 text-sm font-semibold text-destructive-ink">
              {error}
            </p>
          ) : null}
        </Form>
      </DialogContent>
    </Dialog>
  );
}

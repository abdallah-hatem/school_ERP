'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { IsoDate, JobListItem } from '@school-erp/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { callApi } from '@/lib/callApi';
import { DateField } from '@/shared/components/form/fields';
import { Form } from '@/shared/components/form/form';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/shared/components/ui/dialog';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { REOPEN_JOB } from '../apis';
import { DEADLINE_PASSED, serverFieldIssues } from '../lib/job-form';
import { daysUntil, isStale, jobErrorText } from '../lib/job-text';

type Values = { deadline: string | null };

/**
 * Reopen a Closed job (spec → Status, scenario 4): it asks for the deadline it reopens with — kept,
 * a new one, or cleared — which must be today or later on the school's clock. A past one is said
 * under the field before any request (and is the API's 400 `JOB_DEADLINE_PASSED` too).
 */
export function ReopenJobDialog({
  open,
  onOpenChange,
  job,
  title,
  today,
  onStale,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  job: Pick<JobListItem, 'id' | 'deadline'>;
  /** The job's title in the page's language. */
  title: string;
  today: IsoDate;
  onStale: (message: string) => void;
}) {
  const { t, has, locale } = useTranslation();
  const router = useRouter();
  const formId = useId();
  const schema = z.object({
    deadline: z
      .string()
      .nullable()
      .refine((v) => !v || daysUntil(v, today) >= 0, DEADLINE_PASSED),
  });
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { deadline: job.deadline }, mode: 'onChange' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  // Each opening starts from the job's own deadline — shown, and checked at once (a past one says so).
  useEffect(() => {
    if (!open) return;
    form.reset({ deadline: job.deadline });
    if (job.deadline) void form.trigger('deadline');
  }, [open, job.deadline, form]);

  function change(next: boolean) {
    if (busy) return;
    if (!next) setError(null);
    onOpenChange(next);
  }

  async function save(values: Values) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await callApi(REOPEN_JOB(job.id, { deadline: values.deadline || null }), {
        showErrorToast: false,
        showSuccessToast: true,
        successMessage: t('recruitment.jobs.done.reopen', { title }),
      });
      if (res.unauthorized) return;
      if (res.success) {
        onOpenChange(false);
        router.refresh();
        return;
      }
      if (isStale(res)) {
        onStale(jobErrorText(res, { t, has, locale }));
        return;
      }
      const field = serverFieldIssues(res).find((i) => i.field === 'deadline');
      if (field) form.setError('deadline', { message: field.message }, { shouldFocus: true });
      else setError(jobErrorText(res, { t, has, locale }));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        size="md"
        title={t('recruitment.jobs.reopen.title', { title })}
        description={t('recruitment.jobs.reopen.body')}
        closeLabel={t('ui.dialog.close')}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="secondary" className="cursor-pointer" disabled={busy}>
                {t('ui.dialog.cancel')}
              </Button>
            </DialogClose>
            <Button type="submit" form={formId} variant="primary" className="cursor-pointer" loading={busy}>
              {t('recruitment.jobs.reopen.submit')}
            </Button>
          </>
        }
      >
        <Form id={formId} onSubmit={(e) => void form.handleSubmit(save)(e)}>
          <DateField
            control={form.control}
            name="deadline"
            label={t('recruitment.jobs.reopen.deadline')}
            hint={t('recruitment.jobs.reopen.deadlineHint')}
            placeholder={t('recruitment.jobs.form.placeholders.deadline')}
            min={today}
            clearable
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

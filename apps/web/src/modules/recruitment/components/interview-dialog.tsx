'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { RECRUITMENT_LIMITS, schoolDayOf, type IsoDateTime } from '@school-erp/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { DateField, SelectField, TextField } from '@/shared/components/form/fields';
import { Form } from '@/shared/components/form/form';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/shared/components/ui/dialog';
import { formatTimeOfDay } from '@/shared/lib/format';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { INTERVIEW_TIMES, schoolDateTimeOf, schoolInstant } from '../lib/school-time';

type Values = { date: string | null; time: string; place: string };

/**
 * Move to Interview, or change the interview at Interview (spec → Changing the interview): an
 * optional date with its time (half-hour steps, 12-hour, on the school's clock) and an optional
 * place. A date needs a time and a time a date, said under the field before anything is sent.
 * Editing with nothing changed keeps Save greyed with its reason. Nobody is sent an invitation.
 */
export function InterviewDialog({
  open,
  onOpenChange,
  mode,
  reference,
  interviewAt,
  interviewPlace,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'move' | 'edit';
  reference: string;
  interviewAt: IsoDateTime | null;
  interviewPlace: string | null;
  /** Resolves true when done (the dialog closes); false keeps it open. */
  onSubmit: (values: { interviewAt: IsoDateTime | null; interviewPlace: string | null }) => Promise<boolean>;
}) {
  const { t, locale } = useTranslation();
  const formId = useId();
  const initial = initialValues(interviewAt, interviewPlace);
  const schema = z
    .object({
      date: z.string().nullable(),
      time: z.string(),
      place: z.string().max(RECRUITMENT_LIMITS.interviewPlaceMax, t('recruitment.jobs.form.errors.tooLong')),
    })
    .superRefine((v, ctx) => {
      if (v.date && !v.time) ctx.addIssue({ code: 'custom', path: ['time'], message: t('recruitment.application.interview.dateNeedsTime') });
      if (!v.date && v.time) ctx.addIssue({ code: 'custom', path: ['date'], message: t('recruitment.application.interview.timeNeedsDate') });
    });
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: initial });
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  // Each opening starts from the application's interview as it is now.
  useEffect(() => {
    if (open) form.reset(initialValues(interviewAt, interviewPlace));
  }, [open, interviewAt, interviewPlace, form]);

  const values = useWatch({ control: form.control }) as Partial<Values>;
  const unchanged =
    mode === 'edit' && (values.date ?? null) === initial.date && (values.time ?? '') === initial.time && (values.place ?? '').trim() === initial.place.trim();

  // The times offered, plus the interview's own when it is off the half-hour grid, at its place.
  const times = withTime(INTERVIEW_TIMES, initial.time);

  function change(next: boolean) {
    if (busy) return;
    onOpenChange(next);
  }

  async function save(v: Values) {
    if (inFlight.current || unchanged) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const done = await onSubmit({
        interviewAt: v.date && v.time ? schoolInstant(v.date, v.time) : null,
        interviewPlace: v.place.trim() || null,
      });
      if (done) onOpenChange(false);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        size="md"
        title={t(mode === 'edit' ? 'recruitment.application.interview.titleEdit' : 'recruitment.application.interview.titleMove', { reference })}
        description={t('recruitment.application.interview.body')}
        closeLabel={t('ui.dialog.close')}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="secondary" className="cursor-pointer" disabled={busy}>
                {t('ui.dialog.cancel')}
              </Button>
            </DialogClose>
            <Button type="submit" form={formId} className="cursor-pointer" loading={busy} disabled={unchanged} aria-describedby={unchanged ? `${formId}-unchanged` : undefined}>
              {t(mode === 'edit' ? 'recruitment.application.interview.save' : 'recruitment.application.interview.move')}
            </Button>
          </>
        }
      >
        <Form id={formId} onSubmit={(e) => void form.handleSubmit(save)(e)}>
          <div className="grid gap-4 sm:grid-cols-2">
            <DateField
              control={form.control}
              name="date"
              label={t('recruitment.application.interview.date')}
              placeholder={t('recruitment.application.interview.datePlaceholder')}
              min={mode === 'move' ? schoolDayOf(new Date()) : undefined}
              clearable
              disabled={busy}
            />
            <SelectField
              control={form.control}
              name="time"
              label={t('recruitment.application.interview.time')}
              hint={t('recruitment.application.interview.timeHint')}
              placeholder={t('recruitment.application.interview.timePlaceholder')}
              options={times.map((time) => ({ value: time, label: formatTimeOfDay(time, locale) }))}
              searchable={false}
              disabled={busy}
            />
          </div>
          <TextField
            control={form.control}
            name="place"
            label={t('recruitment.application.interview.place')}
            placeholder={t('recruitment.application.interview.placePlaceholder')}
            maxLength={RECRUITMENT_LIMITS.interviewPlaceMax}
            disabled={busy}
          />
          {unchanged ? (
            <p id={`${formId}-unchanged`} className="text-sm text-muted-foreground">
              {t('recruitment.application.interview.unchanged')}
            </p>
          ) : null}
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** The half-hour grid with `time` (`HH:mm`) inserted at its place when it is off the grid. */
function withTime(grid: readonly string[], time: string): readonly string[] {
  if (!time || grid.includes(time)) return grid;
  const at = grid.findIndex((slot) => slot > time);
  return at < 0 ? [...grid, time] : [...grid.slice(0, at), time, ...grid.slice(at)];
}

function initialValues(at: IsoDateTime | null, place: string | null): Values {
  if (!at) return { date: null, time: '', place: place ?? '' };
  const { date, time } = schoolDateTimeOf(at);
  return { date, time, place: place ?? '' };
}

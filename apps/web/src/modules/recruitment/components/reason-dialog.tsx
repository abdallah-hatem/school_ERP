'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { SelectField, TextareaField } from '@/shared/components/form/fields';
import { Form } from '@/shared/components/form/form';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/shared/components/ui/dialog';
import { useTranslation } from '@/shared/providers/i18n-provider';

type Values = { reason: string; note: string };

/** What a submit came to: done (the dialog closes), or refused with the words and the rows named. */
export type ReasonOutcome = { ok: true } | { ok: false; message: string; references?: string[] };

/**
 * A reason picked from a short list, and a note — required with "Other" (G-7, G-23), said under the
 * field before anything is sent. Rejecting one application, rejecting many (bulk, "the remaining N")
 * and Delete now all ask this way. A refusal stays in the dialog with the references it names; the
 * caller decides when a refusal is a stale screen instead (and closes it).
 */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  reasons,
  defaultReason,
  otherReason,
  noteMax,
  labels,
  submitLabel,
  destructive = true,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  /** The reasons in their order, each with its label. */
  reasons: readonly { value: string; label: string }[];
  /** Pre-picked ("position filled" for the remaining N). */
  defaultReason?: string;
  /** The reason that needs a note. */
  otherReason: string;
  noteMax: number;
  labels: { reason: string; reasonPlaceholder: string; note: string; noteHint: string; noteRequired: string; refused?: string };
  submitLabel: string;
  destructive?: boolean;
  onSubmit: (values: { reason: string; note: string | null }) => Promise<ReasonOutcome>;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const schema = z
    .object({ reason: z.string().min(1, t('ui.form.required')), note: z.string().max(noteMax, t('recruitment.jobs.form.errors.tooLong')) })
    .superRefine((v, ctx) => {
      if (v.reason === otherReason && !v.note.trim()) ctx.addIssue({ code: 'custom', path: ['note'], message: labels.noteRequired });
    });
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { reason: defaultReason ?? '', note: '' } });
  const [busy, setBusy] = useState(false);
  const reason = useWatch({ control: form.control, name: 'reason' });
  const [refusal, setRefusal] = useState<{ message: string; references: string[] } | null>(null);
  const inFlight = useRef(false);

  // Each opening starts fresh: the default reason, no note, no refusal from last time.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setRefusal(null);
  }
  useEffect(() => {
    if (open) form.reset({ reason: defaultReason ?? '', note: '' });
  }, [open, defaultReason, form]);

  function change(next: boolean) {
    if (busy) return;
    onOpenChange(next);
  }

  async function save(values: Values) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setRefusal(null);
    try {
      const outcome = await onSubmit({ reason: values.reason, note: values.note.trim() || null });
      if (outcome.ok) onOpenChange(false);
      else setRefusal({ message: outcome.message, references: outcome.references ?? [] });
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
            <Button type="submit" form={formId} variant={destructive ? 'destructive' : 'primary'} className="cursor-pointer" loading={busy}>
              {submitLabel}
            </Button>
          </>
        }
      >
        <Form id={formId} onSubmit={(e) => void form.handleSubmit(save)(e)}>
          <SelectField
            control={form.control}
            name="reason"
            label={labels.reason}
            placeholder={labels.reasonPlaceholder}
            options={reasons.map((r) => ({ value: r.value, label: r.label }))}
            required
            disabled={busy}
          />
          <TextareaField
            control={form.control}
            name="note"
            label={labels.note}
            hint={labels.noteHint}
            placeholder=""
            rows={3}
            maxLength={noteMax}
            required={reason === otherReason}
            disabled={busy}
          />
          {refusal ? (
            <div role="alert" className="flex flex-col gap-1.5 rounded-xl bg-destructive-soft px-3.5 py-2.5 text-sm font-semibold text-destructive-ink">
              <span>{refusal.message}</span>
              {refusal.references.length ? (
                <ul aria-label={labels.refused} data-testid="refused-references" className="flex flex-wrap gap-x-3 gap-y-1 font-normal">
                  {refusal.references.map((ref) => (
                    <li key={ref} dir="ltr" className="tabular">
                      {ref}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </Form>
      </DialogContent>
    </Dialog>
  );
}

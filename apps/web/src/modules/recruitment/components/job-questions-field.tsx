'use client';

import { JOB_QUESTION_TYPES, RECRUITMENT_LIMITS } from '@school-erp/shared';
import { useFieldArray, type Control } from 'react-hook-form';
import { SelectField, SwitchField, TextField } from '@/shared/components/form/fields';
import { Button } from '@/shared/components/ui/button';
import { AddIcon, ChevronDownIcon, LockedIcon, RemoveIcon } from '@/shared/components/ui/icons';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { emptyQuestion, type JobFormValues } from '../lib/job-form';

/**
 * A job's questions (spec → Job question): up to 10, each with its wording in both languages, its
 * answer type and whether it is required, in order. Once the job has an application they are
 * locked (`locked`): nothing can be added, removed, moved, retyped or made required/optional — the
 * answers already sent must still fit — and the box says so; the wording can still be corrected.
 */
export function JobQuestionsField({
  control,
  locked,
  disabled,
}: {
  control: Control<JobFormValues>;
  locked: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  // `keyName`: the questions carry their own `id` (an existing question), which the array must keep.
  const { fields, append, remove, move } = useFieldArray({ control, name: 'questions', keyName: 'key' });
  const full = fields.length >= RECRUITMENT_LIMITS.questionsMax;
  const typeOptions = JOB_QUESTION_TYPES.map((type) => ({ value: type, label: t(`recruitment.questionType.${type}`) }));
  const structure = !locked && !disabled;

  return (
    <div className="flex flex-col gap-4">
      {locked ? (
        <p data-testid="questions-locked" className="flex items-start gap-2.5 rounded-2xl bg-info-soft px-4 py-3 text-sm text-info-ink">
          <LockedIcon className="mt-0.5 size-4.5 shrink-0" />
          {t('recruitment.jobs.form.questions.locked')}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t('recruitment.jobs.form.questions.intro')}</p>
      )}

      {fields.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">
          {t('recruitment.jobs.form.questions.none')}
        </p>
      ) : (
        <ol className="flex flex-col gap-4">
          {fields.map((field, index) => {
            const number = index + 1;
            return (
              <li
                key={field.key}
                data-testid="job-question"
                className="flex flex-col gap-4 rounded-2xl border border-border p-4"
              >
                <div className="flex items-center gap-2">
                  <h3 className="me-auto font-bold">{t('recruitment.jobs.form.questions.item', { number })}</h3>
                  {structure ? (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="cursor-pointer"
                        aria-label={t('recruitment.jobs.form.questions.moveUp', { number })}
                        disabled={index === 0}
                        onClick={() => move(index, index - 1)}
                      >
                        <ChevronDownIcon className="size-5 rotate-180" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="cursor-pointer"
                        aria-label={t('recruitment.jobs.form.questions.moveDown', { number })}
                        disabled={index === fields.length - 1}
                        onClick={() => move(index, index + 1)}
                      >
                        <ChevronDownIcon className="size-5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="cursor-pointer text-destructive-ink hover:bg-destructive-soft"
                        aria-label={t('recruitment.jobs.form.questions.remove', { number })}
                        onClick={() => remove(index)}
                      >
                        <RemoveIcon className="size-5" />
                      </Button>
                    </>
                  ) : null}
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    control={control}
                    name={`questions.${index}.labelEn`}
                    label={t('recruitment.jobs.form.questions.labelEn')}
                    placeholder={t('recruitment.jobs.form.questions.labelEnPlaceholder')}
                    dir="ltr"
                    maxLength={RECRUITMENT_LIMITS.questionLabelMax}
                    required
                    disabled={disabled}
                  />
                  <TextField
                    control={control}
                    name={`questions.${index}.labelAr`}
                    label={t('recruitment.jobs.form.questions.labelAr')}
                    placeholder={t('recruitment.jobs.form.questions.labelArPlaceholder')}
                    dir="rtl"
                    maxLength={RECRUITMENT_LIMITS.questionLabelMax}
                    required
                    disabled={disabled}
                  />
                  <SelectField
                    control={control}
                    name={`questions.${index}.type`}
                    label={t('recruitment.jobs.form.questions.type')}
                    options={typeOptions}
                    disabled={!structure}
                  />
                  <SwitchField
                    control={control}
                    name={`questions.${index}.required`}
                    label={t('recruitment.jobs.form.questions.required')}
                    hint={t('recruitment.jobs.form.questions.requiredHint')}
                    disabled={!structure}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {structure ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" className="cursor-pointer" disabled={full} onClick={() => append(emptyQuestion())}>
            <AddIcon />
            {t('recruitment.jobs.form.questions.add')}
          </Button>
          {full ? <p className="text-sm text-muted-foreground">{t('recruitment.jobs.form.questions.max')}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

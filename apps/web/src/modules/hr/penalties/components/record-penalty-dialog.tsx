'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type EmployeeSummary,
  type IsoDate,
  type NamedRef,
  type PenaltyGroup,
  type PenaltyPreview,
} from '@school-erp/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { useForm, useFormState, useWatch } from 'react-hook-form';
import { callApi } from '@/lib/callApi';
import { DateField, SelectField, TextareaField } from '@/shared/components/form/fields';
import type { ServerOptions } from '@/shared/components/ui/combobox';
import { PICKER_PAGE, useServerOptions } from '@/shared/hooks/use-server-options';
import { Form } from '@/shared/components/form/form';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/shared/components/ui/dialog';
import { PenaltiesIcon } from '@/shared/components/ui/icons';
import { formatCount, formatDate, todayIso } from '@/shared/lib/format';
import { cn } from '@/shared/lib/utils';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { GET_EMPLOYEES } from '../../employees/apis';
import { CREATE_PENALTY, GET_PENALTY_EMPLOYEE_STAGES, GET_PENALTY_GROUPS, GET_PENALTY_PREVIEW } from '../apis';
import { nameIn } from '@/shared/lib/i18n';
import { describeAction, employeeChoice, errorMessage, violationGroups } from '../lib/penalty-text';
import { RecountList } from './recount-list';
import {
  emptyRecordForm,
  fieldForError,
  formToRequest,
  NOTE_MAX,
  recordPenaltySchema,
  type RecordPenaltyValues,
} from '../lib/record-form';

export interface RecordPenaltyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Pre-picked employee (the profile tab): the only choice. Without it the picker asks the API for
   * the employees a penalty can be recorded for as the person types — the active ones and leavers
   * whose last working day is in a month still open (§4) —; the violations always come from the API
   * (what can be recorded now, searched by violation or group name). A leaver's penalty is dated on
   * or before their last working day (`deactivatedOn`).
   */
  employee?: Pick<EmployeeSummary, 'id' | 'code' | 'nameEn' | 'nameAr' | 'deactivatedOn'>;
}

/** The error type of a rule the server refused the save on (`fieldForError`). */
const SERVER_REFUSAL = 'server';
const REFUSABLE_FIELDS = ['employeeId', 'violationId', 'stageId', 'date'] as const;

type PreviewState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; preview: PenaltyPreview }
  | { kind: 'error'; message: string };

/**
 * Record a penalty (§4): employee, violation, date (not in the future) and a note. While the three
 * are set, a live line shows the level and action the server would give ("Level 2 — Deduct 0.5
 * day"); only the latest answer is shown. Saves as pending; rule errors land on their field.
 */
export function RecordPenaltyDialog({ open, onOpenChange, employee }: RecordPenaltyDialogProps) {
  const { t, has, locale } = useTranslation();
  const employeeId = employee?.id;
  // A leaver's last working day, by employee (§4 gap 3: their penalty is dated on or before it).
  const [leftOn, setLeftOn] = useState<ReadonlyMap<string, IsoDate>>(
    () => new Map(employee?.deactivatedOn ? [[employee.id, employee.deactivatedOn]] : []),
  );
  const choice = (e: Pick<EmployeeSummary, 'id' | 'code' | 'nameEn' | 'nameAr' | 'deactivatedOn'>) =>
    employeeChoice(e, locale, e.deactivatedOn ? t('penalties.form.employeeLeft', { date: formatDate(e.deactivatedOn, locale) }) : undefined);
  const employeeSearch = useServerOptions<EmployeeSummary>({
    load: async (search) => {
      const res = await GET_EMPLOYEES({ penaltyRecordable: true, search, limit: PICKER_PAGE });
      const days = res.success && res.data ? res.data.flatMap((e) => (e.deactivatedOn ? [[e.id, e.deactivatedOn] as const] : [])) : [];
      if (days.length > 0) setLeftOn((prev) => new Map([...prev, ...days]));
      return res;
    },
    toOption: choice,
  });
  const employees: ServerOptions = employee
    ? { options: [choice(employee)], onQueryChange: () => undefined, loading: false, selected: choice(employee) }
    : employeeSearch;
  const violations = useServerOptions<PenaltyGroup>({
    load: (search) => GET_PENALTY_GROUPS({ search }),
    toGroups: (groups) => violationGroups(groups, locale),
  });
  const router = useRouter();
  const formId = useId();
  const form = useForm<RecordPenaltyValues>({
    resolver: zodResolver(recordPenaltySchema),
    defaultValues: emptyRecordForm(employeeId, employee?.deactivatedOn),
  });
  const { control, handleSubmit, reset, setError, clearErrors } = form;
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ key: string; state: PreviewState } | null>(null);
  const previewSeq = useRef(0);

  const [watchedEmployee, watchedViolation, watchedDate, watchedStage] = useWatch({
    control,
    name: ['employeeId', 'violationId', 'date', 'stageId'],
  });

  // The employee's stages (owner 2026-11-21): one fills the stage by itself; several → a picker.
  const [stages, setStages] = useState<{ employeeId: string; stages: NamedRef[] } | null>(null);
  const stageSeq = useRef(0);
  useEffect(() => {
    const seq = ++stageSeq.current;
    if (!open || !watchedEmployee) return;
    void callApi(GET_PENALTY_EMPLOYEE_STAGES(watchedEmployee), { showErrorToast: false }).then((res) => {
      if (seq !== stageSeq.current || res.unauthorized || !res.success || !res.data) return;
      const list = res.data.stages;
      setStages({ employeeId: watchedEmployee, stages: list });
      const only = list.length === 1 ? list[0] : undefined;
      form.setValue('stageId', only ? only.id : '', { shouldValidate: false });
    });
  }, [open, watchedEmployee, form]);
  const employeeStages = stages?.employeeId === watchedEmployee ? stages.stages : null;

  // The latest day the penalty can be dated: today, or a leaver's last working day.
  const leaverDay = watchedEmployee ? leftOn.get(watchedEmployee) : undefined;
  const latestDate = leaverDay && leaverDay < todayIso() ? leaverDay : todayIso();
  useEffect(() => {
    if (!leaverDay) return;
    const date = form.getValues('date');
    if (!date || date > leaverDay) form.setValue('date', leaverDay, { shouldValidate: false });
  }, [leaverDay, form]);
  const choosesStage = (employeeStages?.length ?? 0) > 1;

  // The preview's inputs, or null until they are set (and the date isn't in the future). An
  // employee with several stages also needs the stage before it says where the penalty goes.
  const previewKey =
    open && watchedEmployee && watchedViolation && watchedDate && watchedDate <= todayIso() && employeeStages
      ? `${watchedEmployee}|${watchedViolation}|${watchedDate}|${watchedStage}`
      : null;
  const preview: PreviewState =
    previewKey === null ? { kind: 'idle' } : answer?.key === previewKey ? answer.state : { kind: 'loading' };
  // A refused save puts its rule error under its field (once per day → the date). When the preview
  // already says the same, it steps aside: the message shows once (dry run 2026-11-18).
  const { errors } = useFormState({ control });
  const previewRepeatsFieldError =
    preview.kind === 'error' &&
    Object.values(errors).some((error) => error?.message === preview.message);
  // A save the server refused (an approved month, once per day…) stands until the employee,
  // violation or date changes: Save waits, and the date shows only the refusal, not its "Can't be
  // in the future" hint, which read as the cause (dry run 2026-11-20 b).
  const refused = Object.values(errors).some((error) => error?.type === SERVER_REFUSAL);
  const dateRefused = errors.date?.type === SERVER_REFUSAL;
  useEffect(() => {
    clearErrors(REFUSABLE_FIELDS.filter((name) => form.getFieldState(name).error?.type === SERVER_REFUSAL));
  }, [watchedEmployee, watchedViolation, watchedDate, watchedStage, clearErrors, form]);

  // Live preview: one request per change of employee, violation or date; a slower earlier answer
  // never overwrites a later one.
  useEffect(() => {
    const seq = ++previewSeq.current;
    if (previewKey === null) return;
    const [employee = '', violation = '', date = '', stage = ''] = previewKey.split('|');
    void callApi(GET_PENALTY_PREVIEW({ employeeId: employee, violationId: violation, date, stageId: stage || undefined }), {
      showErrorToast: false,
    }).then((res) => {
      if (seq !== previewSeq.current || res.unauthorized) return;
      setAnswer({
        key: previewKey,
        state:
          res.success && res.data
            ? { kind: 'ready', preview: res.data }
            : { kind: 'error', message: errorMessage(res, t, has, t('penalties.preview.failed'), locale) },
      });
    });
  }, [previewKey, t, has, locale]);

  function change(next: boolean) {
    if (busy) return;
    if (!next) {
      reset(emptyRecordForm(employeeId, employee?.deactivatedOn));
      setFormError(null);
      setAnswer(null);
      setStages(null);
    }
    onOpenChange(next);
  }

  async function onSubmit(values: RecordPenaltyValues) {
    if (inFlight.current) return;
    if (choosesStage && !values.stageId) {
      setError('stageId', { type: 'required', message: 'ui.form.required' }, { shouldFocus: true });
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setFormError(null);
    try {
      const res = await callApi(CREATE_PENALTY(formToRequest(values)), {
        showErrorToast: false,
        showSuccessToast: true,
        successMessage: t('penalties.form.saved'),
      });
      if (res.unauthorized) return;
      if (res.success) {
        reset(emptyRecordForm(employeeId, employee?.deactivatedOn));
        setAnswer(null);
        onOpenChange(false);
        router.refresh();
        return;
      }
      const message = errorMessage(res, t, has, t('penalties.form.saveFailed'), locale);
      const field = fieldForError(res.error);
      if (field) setError(field, { type: SERVER_REFUSAL, message }, { shouldFocus: true });
      else setFormError(message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        size="md"
        title={t('penalties.form.title')}
        description={t('penalties.form.description')}
        closeLabel={t('ui.dialog.close')}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="secondary" className="cursor-pointer" disabled={busy}>
                {t('ui.dialog.cancel')}
              </Button>
            </DialogClose>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              className={refused ? 'cursor-not-allowed' : 'cursor-pointer'}
              loading={busy}
              disabled={refused}
            >
              {t('penalties.form.save')}
            </Button>
          </>
        }
      >
        <Form id={formId} onSubmit={(e) => void handleSubmit(onSubmit)(e)}>
          <SelectField
            server={employees}
            control={control}
            name="employeeId"
            label={t('penalties.form.employee')}
            required
            disabled={busy}
            placeholder={t('penalties.form.employeePlaceholder')}
            searchPlaceholder={t('penalties.form.employeeSearch')}
            emptyText={t('penalties.form.noEmployees')}
            noMatchesText={t('penalties.form.noEmployeeMatches')}
          />
          <SelectField
            server={violations}
            control={control}
            name="violationId"
            label={t('penalties.form.violation')}
            required
            disabled={busy}
            placeholder={t('penalties.form.violationPlaceholder')}
            searchPlaceholder={t('penalties.form.violationSearch')}
            emptyText={t('penalties.form.noViolations')}
            noMatchesText={t('penalties.form.noViolationMatches')}
          />
          {choosesStage && employeeStages ? (
            <SelectField
              control={control}
              name="stageId"
              label={t('penalties.form.stage')}
              required
              disabled={busy}
              placeholder={t('penalties.form.stagePlaceholder')}
              hint={t('penalties.form.stageHint')}
              // The employee's own stages (at most 21: the main stage plus up to 20 others): their
              // record's parts, not a list to search.
              // eslint-disable-next-line local/server-pickers -- one employee's own stages, at most 21 (the main stage plus up to 20, capped by the API), not the school's list
              options={employeeStages.map((s) => ({ value: s.id, label: nameIn(s, locale) }))}
            />
          ) : null}
          <DateField
            control={control}
            name="date"
            label={t('penalties.form.date')}
            required
            disabled={busy}
            placeholder={t('penalties.form.datePlaceholder')}
            hint={
              dateRefused
                ? undefined
                : leaverDay
                  ? t('penalties.form.dateHintLeaver', { date: formatDate(leaverDay, locale) })
                  : t('penalties.form.dateHint')
            }
            max={latestDate}
          />
          {previewRepeatsFieldError ? null : (
            <PreviewLine
              state={preview}
              stage={employeeStages?.find((s) => s.id === watchedStage) ?? null}
            />
          )}
          {preview.kind === 'ready' ? (
            <RecountList
              recount={preview.preview.recount}
              elsewhere={preview.preview.recountElsewhere}
              note={t('penalties.recount.recordNote')}
            />
          ) : null}
          <TextareaField
            control={control}
            name="note"
            label={t('penalties.form.note')}
            disabled={busy}
            placeholder={t('penalties.form.notePlaceholder')}
            rows={3}
            maxLength={NOTE_MAX}
          />
          {formError ? (
            <p role="alert" className="rounded-xl bg-destructive-soft px-3.5 py-2.5 text-sm font-semibold text-destructive-ink">
              {formError}
            </p>
          ) : null}
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function PreviewLine({ state, stage }: { state: PreviewState; stage: NamedRef | null }) {
  const { t, locale } = useTranslation();
  let line: string;
  let detail: string | null = null;
  let route: string | null = null;
  switch (state.kind) {
    case 'idle':
      line = t('penalties.preview.idle');
      break;
    case 'loading':
      line = t('penalties.preview.loading');
      break;
    case 'error':
      line = state.message;
      break;
    case 'ready': {
      const { level, action, priorCount } = state.preview;
      line = t('penalties.preview.line', { level, action: describeAction(t, locale, action, state.preview) });
      detail =
        priorCount === 0
          ? t('penalties.preview.priorNone')
          : priorCount === 1
            ? t('penalties.preview.priorOne')
            : t('penalties.preview.priorMany', { count: formatCount(priorCount) });
      // Where it goes (§4 two steps): the stage head first, or straight to HR and why.
      const stageName = stage ? nameIn(stage, locale) : '';
      const { startsAs, reviewSkip } = state.preview;
      route =
        startsAs === 'PENDING_REVIEW'
          ? t('penalties.form.startsReview', { stage: stageName })
          : startsAs === 'WAITING_HR' && reviewSkip
            ? t(`penalties.form.startsHr.${reviewSkip}`, { stage: stageName })
            : null;
      break;
    }
  }
  const tone =
    state.kind === 'ready'
      ? 'bg-warning-soft text-warning-ink'
      : state.kind === 'error'
        ? 'bg-destructive-soft text-destructive-ink'
        : 'bg-muted text-muted-foreground';
  return (
    <section
      aria-label={t('penalties.preview.label')}
      aria-busy={state.kind === 'loading' || undefined}
      className={cn('flex items-start gap-3 rounded-xl px-3.5 py-3', tone)}
    >
      <PenaltiesIcon className="mt-0.5 size-5 shrink-0" />
      <div aria-live="polite" className="flex min-w-0 flex-col gap-0.5">
        <p data-testid="penalty-preview" className="text-sm font-bold break-words">
          {line}
        </p>
        {detail ? <p className="text-xs">{detail}</p> : null}
        {route ? (
          <p data-testid="penalty-route" className="text-xs font-semibold">
            {route}
          </p>
        ) : null}
      </div>
    </section>
  );
}

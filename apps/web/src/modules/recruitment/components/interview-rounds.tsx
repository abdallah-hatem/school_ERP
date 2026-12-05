'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  INTERVIEW_ROUND_RESULTS,
  InterviewRoundResult,
  RECRUITMENT_LIMITS,
  type Application,
  type EmployeeSummary,
  type InterviewRound,
  type InterviewRoundCreateInput,
  type IsoDateTime,
  type ListItem,
} from '@school-erp/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { useCan } from '@/core/auth';
import { GET_EMPLOYEES } from '@/modules/hr';
import { RowActions } from '@/shared/components/data-table/row-actions';
import { DateField, SelectField, TextareaField, TextField } from '@/shared/components/form/fields';
import { Form } from '@/shared/components/form/form';
import { Button } from '@/shared/components/ui/button';
import { Combobox } from '@/shared/components/ui/combobox';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { Dialog, DialogClose, DialogContent } from '@/shared/components/ui/dialog';
import { AddIcon, CancelledIcon, CloseIcon, EditIcon, ReadyIcon } from '@/shared/components/ui/icons';
import { StatusPill, type StatusTone } from '@/shared/components/ui/status-pill';
import { PICKER_PAGE, useServerOptions } from '@/shared/hooks/use-server-options';
import { formatDateTime, formatTimeOfDay } from '@/shared/lib/format';
import { localName } from '@/shared/lib/i18n';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { GET_INTERVIEW_TYPES } from '../apis';
import { employeeLabel } from '../lib/application-text';
import { roundTypeName } from '../lib/round-text';
import { INTERVIEW_TIMES, schoolDateTimeOf, schoolInstant } from '../lib/school-time';
import { FactsCard } from './job-details';

/** A result's pill: done well, not, missed, or still to come. */
const RESULT_TONE: Record<InterviewRoundResult, StatusTone> = {
  SCHEDULED: 'info',
  PASSED: 'success',
  NOT_PASSED: 'danger',
  NO_SHOW: 'warning',
};

/** `Round 2 · Technical`, or only the type for a cancelled round (it has no number). */
export function roundTitle(round: Pick<InterviewRound, 'number' | 'type'>, t: (key: string, values?: Record<string, string | number>) => string, locale: 'en' | 'ar'): string {
  const type = roundTypeName(round.type, t, locale);
  return round.number === null ? type : `${t('recruitment.application.rounds.number', { number: round.number })} · ${type}`;
}

/**
 * The application's interview rounds (owner, 2026-12-05) in date order: each with its type, date and
 * time on the school's clock, place, interviewers, result and note; a cancelled one kept, marked
 * cancelled, with who cancelled it. Managers add, edit, record a result or cancel while the
 * application is at Interview (`actions.rounds`); otherwise the rounds are read only. Nobody is sent
 * an invitation.
 */
export function RoundsCard({
  app,
  manage,
  busy,
  onAdd,
  onEdit,
  onResult,
  onCancel,
}: {
  app: Application;
  manage: boolean;
  busy: boolean;
  onAdd: () => void;
  onEdit: (round: InterviewRound) => void;
  onResult: (round: InterviewRound) => void;
  onCancel: (round: InterviewRound) => void;
}) {
  const { t, locale } = useTranslation();
  const canWrite = manage && app.actions.rounds;
  const full = app.rounds.length >= RECRUITMENT_LIMITS.roundsMax;
  // When the page was drawn: a round whose time has passed without a result says so.
  const [now] = useState(() => Date.now());
  return (
    <FactsCard title={t('recruitment.application.rounds.title')} testId="rounds" measure="tight">
      {app.rounds.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(canWrite ? 'recruitment.application.rounds.emptyManage' : 'recruitment.application.rounds.empty')}</p>
      ) : (
        <ol data-testid="rounds-list" className="flex flex-col gap-2.5">
          {app.rounds.map((round) => {
            const title = roundTitle(round, t, locale);
            const cancelled = round.cancelled !== null;
            const past = round.scheduledAt !== null && new Date(round.scheduledAt).getTime() < now;
            return (
              <li key={round.id} data-testid="round" className="flex flex-col gap-1.5 rounded-xl bg-muted px-3.5 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col gap-1">
                    <h3 className={cancelled ? 'text-sm font-semibold break-words text-muted-foreground line-through' : 'text-sm font-semibold break-words'}>{title}</h3>
                    <span className="self-start">
                      {cancelled ? (
                        <StatusPill tone="neutral">{t('recruitment.application.rounds.cancelled')}</StatusPill>
                      ) : (
                        <StatusPill tone={RESULT_TONE[round.result]}>{t(`recruitment.application.rounds.result.${round.result}`)}</StatusPill>
                      )}
                    </span>
                  </div>
                  {canWrite && !cancelled ? (
                    <RowActions
                      label={t('recruitment.application.rounds.actions.label', { number: round.number ?? '' })}
                      disabled={busy}
                      actions={[
                        { id: 'edit', label: t('recruitment.application.rounds.actions.edit'), icon: EditIcon, onSelect: () => onEdit(round) },
                        { id: 'result', label: t('recruitment.application.rounds.actions.result'), icon: ReadyIcon, onSelect: () => onResult(round) },
                        { id: 'cancel', label: t('recruitment.application.rounds.actions.cancel'), icon: CancelledIcon, destructive: true, onSelect: () => onCancel(round) },
                      ]}
                    />
                  ) : null}
                </div>
                <dl className="flex flex-col gap-1 text-sm">
                  <dd className="font-semibold">{round.scheduledAt ? formatDateTime(round.scheduledAt, locale) : t('recruitment.application.rounds.noDate')}</dd>
                  {!cancelled && past && round.result === InterviewRoundResult.SCHEDULED ? (
                    <dd className="text-xs text-muted-foreground">{t('recruitment.application.rounds.notRecorded')}</dd>
                  ) : null}
                  {round.place ? (
                    <div className="flex flex-wrap gap-x-1.5">
                      <dt className="text-muted-foreground">{t('recruitment.application.rounds.place')}:</dt>
                      <dd className="break-words">{round.place}</dd>
                    </div>
                  ) : null}
                  {round.interviewers.length ? (
                    <div className="flex flex-wrap gap-x-1.5">
                      <dt className="text-muted-foreground">{t('recruitment.application.rounds.interviewers')}:</dt>
                      <dd className="break-words">{round.interviewers.map((i) => localName(i, locale) || i.nameEn).join(locale === 'ar' ? '، ' : ', ')}</dd>
                    </div>
                  ) : null}
                  {round.note ? (
                    <div className="flex flex-col">
                      <dt className="text-muted-foreground">{t('recruitment.application.rounds.note')}</dt>
                      <dd className="break-words whitespace-pre-line">{round.note}</dd>
                    </div>
                  ) : null}
                  {round.cancelled ? (
                    <dd className="text-xs text-muted-foreground">
                      {round.cancelled.by
                        ? t('recruitment.application.rounds.cancelledBy', { name: round.cancelled.by, when: formatDateTime(round.cancelled.at, locale) })
                        : t('recruitment.application.rounds.cancelledAt', { when: formatDateTime(round.cancelled.at, locale) })}
                    </dd>
                  ) : null}
                </dl>
              </li>
            );
          })}
        </ol>
      )}
      {canWrite ? (
        <Button variant="secondary" className="w-full cursor-pointer justify-center" disabled={busy || full} onClick={onAdd} data-action="add-round">
          <AddIcon />
          {t('recruitment.application.rounds.add')}
        </Button>
      ) : manage && app.rounds.length > 0 ? (
        <p className="text-xs text-muted-foreground">{t('recruitment.application.rounds.readOnly')}</p>
      ) : null}
      {canWrite && full ? <p className="text-xs text-muted-foreground">{t('errors.INTERVIEW_ROUNDS_FULL', { max: RECRUITMENT_LIMITS.roundsMax })}</p> : null}
    </FactsCard>
  );
}

type RoundValues = { typeId: string; date: string | null; time: string; place: string; note: string };
type Chosen = { id: string; label: string };

/**
 * Add or edit a round: its type (the school's list, Settings → Recruitment; a type hidden since stays
 * on the round it's on), date and time (half-hour steps, 12-hour, on the school's clock), place,
 * up to five interviewers (HR's staff, searched by the API — shown to whoever may see employees), and
 * a note. Editing with nothing changed keeps Save greyed with its reason. The page renders it with a
 * new `key` each time it opens.
 */
export function RoundDialog({
  open,
  onOpenChange,
  reference,
  round,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reference: string;
  /** The round being edited; null adds one. */
  round: InterviewRound | null;
  /** Resolves true when done (the dialog closes); false keeps it open. */
  onSubmit: (body: InterviewRoundCreateInput) => Promise<boolean>;
}) {
  const { t, locale } = useTranslation();
  const can = useCan();
  const pickPeople = can('hr.employees.view');
  const formId = useId();
  const initial = initialRound(round);
  const initialPeople: Chosen[] = (round?.interviewers ?? []).map((i) => ({ id: i.id, label: employeeLabel(i, locale) }));
  const schema = z.object({
    typeId: z.string().min(1, t('recruitment.application.rounds.dialog.typeRequired')),
    date: z.string({ error: t('recruitment.application.rounds.dialog.dateRequired') }).min(1, t('recruitment.application.rounds.dialog.dateRequired')),
    time: z.string().min(1, t('recruitment.application.rounds.dialog.timeRequired')),
    place: z.string().max(RECRUITMENT_LIMITS.interviewPlaceMax, t('recruitment.jobs.form.errors.tooLong')),
    note: z.string().max(RECRUITMENT_LIMITS.roundNoteMax, t('recruitment.jobs.form.errors.tooLong')),
  });
  const form = useForm<RoundValues>({ resolver: zodResolver(schema) as never, defaultValues: initial });
  const [people, setPeople] = useState<Chosen[]>(initialPeople);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  // Each opening is a fresh dialog (the page keys it per opening), so it starts from the round as it is now.

  const typeOption = round?.type ? { value: round.type.id, label: localName(round.type, locale) || round.type.nameEn } : null;
  const types = useServerOptions<ListItem>({
    load: (q) => GET_INTERVIEW_TYPES({ search: q, limit: PICKER_PAGE }),
    toOption: (item) => ({ value: item.id, label: localName(item, locale) || item.nameEn }),
    selected: typeOption,
  });
  const staff = useServerOptions<EmployeeSummary>({
    load: (q) => GET_EMPLOYEES({ search: q, limit: PICKER_PAGE }),
    // Someone already on the round can't be added twice: shown, not pickable.
    toOption: (e) => ({ value: e.id, label: employeeLabel(e, locale), disabled: people.some((p) => p.id === e.id) }),
  });

  const values = useWatch({ control: form.control }) as Partial<RoundValues>;
  const samePeople = people.length === initialPeople.length && people.every((p) => initialPeople.some((i) => i.id === p.id));
  const unchanged =
    round !== null &&
    (values.typeId ?? '') === initial.typeId &&
    (values.date ?? null) === initial.date &&
    (values.time ?? '') === initial.time &&
    (values.place ?? '').trim() === initial.place.trim() &&
    (values.note ?? '').trim() === initial.note.trim() &&
    samePeople;
  const typeHidden = round?.type && !round.type.isActive && values.typeId === round.type.id;
  const peopleFull = people.length >= RECRUITMENT_LIMITS.roundInterviewersMax;
  const times = withTime(INTERVIEW_TIMES, initial.time);

  function change(next: boolean) {
    if (busy) return;
    onOpenChange(next);
  }

  async function save(v: RoundValues) {
    if (inFlight.current || unchanged || !v.date) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const done = await onSubmit({
        typeId: v.typeId,
        scheduledAt: schoolInstant(v.date, v.time),
        place: v.place.trim() || null,
        interviewerIds: people.map((p) => p.id),
        note: v.note.trim() || null,
      });
      if (done) onOpenChange(false);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const title = round
    ? t('recruitment.application.rounds.dialog.titleEdit', { number: round.number ?? '', reference })
    : t('recruitment.application.rounds.dialog.titleAdd', { reference });

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        size="md"
        title={title}
        description={t('recruitment.application.rounds.dialog.body')}
        closeLabel={t('ui.dialog.close')}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="secondary" className="cursor-pointer" disabled={busy}>
                {t('ui.dialog.cancel')}
              </Button>
            </DialogClose>
            <Button type="submit" form={formId} variant="primary" className="cursor-pointer" loading={busy} disabled={unchanged} aria-describedby={unchanged ? `${formId}-unchanged` : undefined}>
              {t(round ? 'recruitment.application.rounds.dialog.save' : 'recruitment.application.rounds.dialog.add')}
            </Button>
          </>
        }
      >
        <Form id={formId} onSubmit={(e) => void form.handleSubmit(save)(e)}>
          <SelectField
            control={form.control}
            name="typeId"
            label={t('recruitment.application.rounds.dialog.type')}
            placeholder={t('recruitment.application.rounds.dialog.typePlaceholder')}
            hint={typeHidden ? t('recruitment.application.rounds.dialog.typeHidden') : undefined}
            emptyText={t('recruitment.application.rounds.noTypes')}
            server={types}
            required
            disabled={busy}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <DateField
              control={form.control}
              name="date"
              label={t('recruitment.application.rounds.dialog.date')}
              placeholder={t('recruitment.application.rounds.dialog.datePlaceholder')}
              required
              disabled={busy}
            />
            <SelectField
              control={form.control}
              name="time"
              label={t('recruitment.application.rounds.dialog.time')}
              hint={t('recruitment.application.rounds.dialog.timeHint')}
              placeholder={t('recruitment.application.rounds.dialog.timePlaceholder')}
              options={times.map((time) => ({ value: time, label: formatTimeOfDay(time, locale) }))}
              searchable={false}
              required
              disabled={busy}
            />
          </div>
          <TextField
            control={form.control}
            name="place"
            label={t('recruitment.application.rounds.dialog.place')}
            placeholder={t('recruitment.application.rounds.dialog.placePlaceholder')}
            maxLength={RECRUITMENT_LIMITS.interviewPlaceMax}
            disabled={busy}
          />
          <div className="flex flex-col gap-2">
            <label htmlFor={`${formId}-people`} className="text-sm font-semibold">
              {t('recruitment.application.rounds.dialog.interviewers')}
            </label>
            {people.length ? (
              <ul data-testid="round-interviewers" className="flex flex-wrap gap-1.5">
                {people.map((p) => (
                  <li key={p.id} className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-1 ps-3 pe-1 text-sm">
                    <bdi className="min-w-0 truncate">{p.label}</bdi>
                    {pickPeople ? (
                      <button
                        type="button"
                        className="tap-target inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-card hover:text-foreground focus-visible:outline-3 focus-visible:outline-ring/55"
                        aria-label={t('recruitment.application.rounds.dialog.removeInterviewer', { name: p.label })}
                        disabled={busy}
                        onClick={() => setPeople((list) => list.filter((x) => x.id !== p.id))}
                      >
                        <CloseIcon className="size-4" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {pickPeople ? (
              <>
                <Combobox
                  id={`${formId}-people`}
                  server={staff}
                  value={null}
                  onValueChange={(value) => {
                    const option = staff.options.find((o) => o.value === value);
                    if (!option || people.some((p) => p.id === value) || peopleFull) return;
                    setPeople((list) => [...list, { id: option.value, label: option.label }]);
                  }}
                  placeholder={t('recruitment.application.rounds.dialog.interviewersPlaceholder')}
                  searchPlaceholder={t('recruitment.application.rounds.dialog.interviewersPlaceholder')}
                  emptyText={t('ui.form.noOptions')}
                  noMatchesText={t('ui.form.noMatches')}
                  disabled={busy || peopleFull}
                  aria-describedby={`${formId}-people-hint`}
                />
                <p id={`${formId}-people-hint`} className="text-xs text-muted-foreground">
                  {peopleFull
                    ? t('recruitment.application.rounds.dialog.interviewersFull')
                    : t('recruitment.application.rounds.dialog.interviewersHint', { max: RECRUITMENT_LIMITS.roundInterviewersMax })}
                </p>
              </>
            ) : null}
          </div>
          <TextareaField
            control={form.control}
            name="note"
            label={t('recruitment.application.rounds.dialog.note')}
            placeholder={t('recruitment.application.rounds.dialog.notePlaceholder')}
            rows={3}
            maxLength={RECRUITMENT_LIMITS.roundNoteMax}
            disabled={busy}
          />
          {unchanged ? (
            <p id={`${formId}-unchanged`} className="text-sm text-muted-foreground">
              {t('recruitment.application.rounds.dialog.unchanged')}
            </p>
          ) : null}
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** Record a round's result: Passed, Didn't pass, Didn't attend — or Scheduled again to undo one. */
export function RoundResultDialog({
  open,
  onOpenChange,
  round,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  round: InterviewRound | null;
  onSubmit: (result: InterviewRoundResult) => Promise<boolean>;
}) {
  const { t, locale } = useTranslation();
  const formId = useId();
  const form = useForm<{ result: string }>({ defaultValues: { result: round?.result ?? InterviewRoundResult.SCHEDULED } });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) form.reset({ result: round?.result ?? InterviewRoundResult.SCHEDULED });
  }, [open, round, form]);
  const chosen = useWatch({ control: form.control, name: 'result' });
  const unchanged = chosen === round?.result;

  async function save(v: { result: string }) {
    if (busy || unchanged) return;
    setBusy(true);
    try {
      if (await onSubmit(v.result as InterviewRoundResult)) onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        size="sm"
        title={round ? t('recruitment.application.rounds.resultDialog.title', { number: round.number ?? '', type: roundTypeName(round.type, t, locale) }) : ''}
        description={t('recruitment.application.rounds.resultDialog.body')}
        closeLabel={t('ui.dialog.close')}
        footer={
          <>
            <DialogClose asChild>
              <Button variant="secondary" className="cursor-pointer" disabled={busy}>
                {t('ui.dialog.cancel')}
              </Button>
            </DialogClose>
            <Button type="submit" form={formId} variant="primary" className="cursor-pointer" loading={busy} disabled={unchanged} aria-describedby={unchanged ? `${formId}-unchanged` : undefined}>
              {t('recruitment.application.rounds.resultDialog.save')}
            </Button>
          </>
        }
      >
        <Form id={formId} onSubmit={(e) => void form.handleSubmit(save)(e)}>
          <SelectField
            control={form.control}
            name="result"
            label={t('recruitment.application.rounds.resultDialog.label')}
            options={INTERVIEW_ROUND_RESULTS.map((r) => ({ value: r, label: t(`recruitment.application.rounds.result.${r}`) }))}
            searchable={false}
            disabled={busy}
          />
          {unchanged ? (
            <p id={`${formId}-unchanged`} className="text-sm text-muted-foreground">
              {t('recruitment.application.rounds.resultDialog.unchanged')}
            </p>
          ) : null}
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** Cancel a round: it stays, marked cancelled, and can't be changed afterwards. */
export function CancelRoundDialog({
  open,
  onOpenChange,
  round,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  round: InterviewRound | null;
  onConfirm: () => Promise<boolean>;
}) {
  const { t, locale } = useTranslation();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={round ? t('recruitment.application.rounds.confirmCancel.title', { number: round.number ?? '', type: roundTypeName(round.type, t, locale) }) : ''}
      description={t('recruitment.application.rounds.confirmCancel.body')}
      confirmLabel={t('recruitment.application.rounds.confirmCancel.confirm')}
      tone="destructive"
      onConfirm={onConfirm}
    />
  );
}

/** The half-hour grid with `time` (`HH:mm`) inserted at its place when it is off the grid. */
function withTime(grid: readonly string[], time: string): readonly string[] {
  if (!time || grid.includes(time)) return grid;
  const at = grid.findIndex((slot) => slot > time);
  return at < 0 ? [...grid, time] : [...grid.slice(0, at), time, ...grid.slice(at)];
}

function initialRound(round: InterviewRound | null): RoundValues {
  const at: IsoDateTime | null = round?.scheduledAt ?? null;
  const when = at ? schoolDateTimeOf(at) : { date: null, time: '' };
  return { typeId: round?.type?.id ?? '', date: when.date, time: when.time, place: round?.place ?? '', note: round?.note ?? '' };
}

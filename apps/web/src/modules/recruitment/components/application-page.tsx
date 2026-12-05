'use client';

import {
  ApplicationDeletionReason,
  ApplicationStage,
  DELETE_NOW_REASONS,
  ErrorCode,
  JobStatus,
  RECRUITMENT_LIMITS,
  RejectionReason,
  type Application,
  type ApplicationDeleteNowInput,
  type ApplicationRejectInput,
  type InterviewRound,
  type MoveTargetStage,
  type PermissionKey,
} from '@school-erp/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useId, useState, useTransition, type ReactNode } from 'react';
import { useCan } from '@/core/auth';
import { callApi } from '@/lib/callApi';
import { handleResponse } from '@/lib/handleResponse';
import type { ApiResult } from '@/lib/types';
import { PageHeader } from '@/shared/components/layout/page-header';
import { activeRecordTab, RecordTabs, type RecordTab } from '@/shared/components/layout/record-tabs';
import { Button } from '@/shared/components/ui/button';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import { CloseIcon, RatingStarIcon } from '@/shared/components/ui/icons';
import { Skeleton, SkeletonPill, SkeletonProse, SkeletonText } from '@/shared/components/ui/skeleton';
import { formatCount, formatDate, formatDateTime } from '@/shared/lib/format';
import { cn } from '@/shared/lib/utils';
import { useTranslation } from '@/shared/providers/i18n-provider';
import {
  ADD_APPLICATION_NOTE,
  ADD_ROUND,
  CANCEL_ROUND,
  DELETE_APPLICATION_NOW,
  MOVE_APPLICATION,
  RATE_APPLICATION,
  REJECT_APPLICATION,
  REOPEN_APPLICATION,
  SET_ROUND_RESULT,
  UPDATE_ROUND,
  WITHDRAW_APPLICATION,
} from '../apis';
import { abilityLabel, applicationAbilities, applicationErrorText, isApplicationStale, type ApplicationAbility } from '../lib/application-text';
import { jobTitle } from '../lib/job-text';
import { CvLink, dayOf, StagePill } from './application-bits';
import { useRejectReasons } from './bulk-reject-dialog';
import { CancelRoundDialog, RoundDialog, RoundResultDialog, RoundsCard } from './interview-rounds';
import { StaleNotice } from './job-bits';
import { EmployeeFormClosedNotice, HiredEmployee, LinkEmployeeDialog } from './hire';
import { Fact, Facts, FactsCard } from './job-details';
import { ReasonDialog, type ReasonOutcome } from './reason-dialog';

/** The application page's sections: `''` = the application, `history` = its audit entries. */
export const APPLICATION_TABS: readonly { key: string; labelKey: string; segment: string; permission?: readonly PermissionKey[] }[] = [
  { key: 'application', labelKey: 'recruitment.application.tabs.application', segment: '' },
  { key: 'history', labelKey: 'recruitment.application.tabs.history', segment: 'history', permission: ['core.audit.view'] },
];

export function ApplicationTabs({ applicationHref }: { applicationHref: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const tabs: RecordTab[] = APPLICATION_TABS.filter((tab) => !tab.permission || can(tab.permission)).map((tab) => ({
    key: tab.key,
    label: t(tab.labelKey),
    segment: tab.segment,
  }));
  const active = activeRecordTab(usePathname() ?? '', applicationHref, tabs);
  return <RecordTabs label={t('recruitment.application.tabs.label')} recordHref={applicationHref} tabs={tabs} active={active} />;
}

/**
 * An application's page around its tabs (plan T11): the applicant's name (the reference once
 * deleted), the stage pill, "APP-0012 · applied to Maths teacher on 3 Feb 2027", the way back to its
 * job, and the tabs. The route's layout renders it once.
 */
export function ApplicationShell({ app, recruitmentHref, children }: { app: Application; recruitmentHref: string; children: ReactNode }) {
  const { t, locale } = useTranslation();
  const job = jobTitle(app.job, { t, locale });
  const applicationHref = `${recruitmentHref}/applications/${app.id}`;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={app.fullName ?? t('recruitment.application.deletedTitle')}
        status={<StagePill stage={app.stage} />}
        description={t('recruitment.application.appliedTo', { reference: app.reference, job, date: dayOf(app.appliedAt, locale) })}
        breadcrumbs={[
          { label: t('recruitment.title') },
          { label: t('recruitment.jobs.title'), href: `${recruitmentHref}/jobs` },
          { label: job, href: `${recruitmentHref}/jobs/${app.job.id}` },
          { label: app.reference },
        ]}
        breadcrumbsLabel={t('ui.shell.breadcrumbs')}
      />
      <ApplicationTabs applicationHref={applicationHref} />
      {children}
    </div>
  );
}

/** A sample applicant's name: only its width shows, under the skeleton's shimmer. */
const SKELETON_NAME = { en: 'Mona Ahmed Hassan', ar: 'منى أحمد حسن' } as const;

/** The header and tabs while the application loads, over the opened tab's skeleton. */
export function ApplicationShellSkeleton({ applicationHref, children }: { applicationHref: string; children: ReactNode }) {
  const { t, locale } = useTranslation();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={<SkeletonProse>{SKELETON_NAME[locale]}</SkeletonProse>}
        status={<SkeletonPill>{t('recruitment.stage.NEW')}</SkeletonPill>}
        description={
          <SkeletonProse>
            {t('recruitment.application.appliedTo', {
              reference: 'APP-0012',
              job: locale === 'ar' ? 'معلم رياضيات' : 'Maths teacher',
              date: formatDate('2027-02-03', locale),
            })}
          </SkeletonProse>
        }
        breadcrumbs={[
          { label: t('recruitment.title') },
          { label: t('recruitment.jobs.title'), href: `/${locale}/recruitment/jobs` },
          { label: ' ' },
          { label: ' ' },
        ]}
        breadcrumbsLabel={t('ui.shell.breadcrumbs')}
      />
      <ApplicationTabs applicationHref={applicationHref} />
      {children}
    </div>
  );
}

type Dialog =
  /** `opening`: a new one each time, so the form starts from the round as it is now. */
  | { kind: 'round'; round: InterviewRound | null; opening: number }
  | { kind: 'roundResult' | 'roundCancel'; round: InterviewRound }
  | { kind: 'hired' | 'withdraw' | 'reopen' | 'reject' | 'deleteNow' | 'linkEmployee' }
  | null;

/**
 * The application tab (plan T11; spec → The pipeline, G-5 – G-8, G-23): the applicant and the CV,
 * the answers, the stage with only the moves its stage allows and Reject, Mark withdrawn, Reopen and
 * Delete now (each greyed with its reason when it doesn't apply), the interview rounds (owner,
 * 2026-12-05: added and changed only at Interview), append-only notes, one's own stars with the average, and other applications by the same applicant.
 * A refused write that means the page is out of date (someone moved it first) is the stale notice —
 * who moved it to which stage and when — with Reload; nothing is retried.
 */
export function ApplicationView({ app, recruitmentHref }: { app: Application; recruitmentHref: string }) {
  const { t, has, locale } = useTranslation();
  const router = useRouter();
  const can = useCan();
  const [reloading, startReload] = useTransition();
  const [stale, setStale] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  // A write, or the refresh after it, is under way: every action waits, so nothing is sent twice
  // or with the stage the page showed before the write (scenario 20).
  const busy = writing || running !== null || reloading;

  const manage = can(['recruitment.applications.view', 'recruitment.applications.manage']);
  const review = can(['recruitment.applications.view', 'recruitment.applications.review']);
  const deleteNow = can(['recruitment.applications.manage', 'recruitment.settings.edit']);
  const archived = app.job.status === JobStatus.ARCHIVED;
  const abilities = applicationAbilities(app, { manage, deleteNow });

  function reload() {
    startReload(() => {
      router.refresh();
      setStale(null);
    });
  }

  /**
   * After a write: the done toast and a refresh; a stale refusal → the notice (the dialog closes);
   * any other refusal → its toast. Returns whether the dialog may close.
   */
  async function write(request: Promise<ApiResult<unknown>>, done: string): Promise<boolean> {
    setWriting(true);
    let res: ApiResult<unknown>;
    try {
      res = await callApi(request, { showErrorToast: false, showSuccessToast: true, successMessage: done });
    } finally {
      setWriting(false);
    }
    if (res.unauthorized) return false;
    if (res.success) {
      startReload(() => router.refresh());
      return true;
    }
    const failure = res as { error?: unknown; message?: unknown; params?: unknown; data?: unknown };
    if (isApplicationStale(failure) || failure.error === ErrorCode.OWN_APPLICATION) {
      setStale(applicationErrorText(failure, { t, has, locale }));
      setDialog(null);
      return false;
    }
    await handleResponse({ response: { ...res, message: applicationErrorText(failure, { t, has, locale }) } });
    return false;
  }

  async function run(ability: ApplicationAbility) {
    if (busy) return;
    if (ability.kind === 'move' && ability.to) {
      if (ability.to === ApplicationStage.HIRED) return setDialog({ kind: 'hired' });
      return move(ability.to, ability.id);
    }
    if (ability.kind === 'reject' || ability.kind === 'withdraw' || ability.kind === 'reopen' || ability.kind === 'deleteNow') {
      setDialog({ kind: ability.kind });
    }
  }

  async function move(to: MoveTargetStage, id: string) {
    if (busy) return;
    setRunning(id);
    try {
      await write(
        MOVE_APPLICATION(app.id, { fromStage: app.stage, toStage: to }),
        t('recruitment.application.done.move', { reference: app.reference, stage: t(`recruitment.stage.${to}`) }),
      );
    } finally {
      setRunning(null);
    }
  }

  if (app.deletedAt) return <DeletedApplication app={app} recruitmentHref={recruitmentHref} />;

  return (
    <div className="flex flex-col gap-5">
      <EmployeeFormClosedNotice />
      {stale ? <StaleNotice message={stale} onReload={reload} onDismiss={() => setStale(null)} reloading={reloading} /> : null}
      <ApplicationColumns
        stage={
          <StageCard
            app={app}
            abilities={abilities}
            manage={manage}
            running={running}
            busy={busy}
            onRun={(a) => void run(a)}
            hired={
              <HiredEmployee
                app={app}
                employeesHref={`/${locale}/employees`}
                createHref={`${recruitmentHref}/applications/${app.id}/employee`}
                busy={busy}
                onLink={() => setDialog({ kind: 'linkEmployee' })}
              />
            }
          />
        }
        rounds={
          app.stage === ApplicationStage.INTERVIEW || app.rounds.length > 0 ? (
            <RoundsCard
              app={app}
              manage={manage}
              busy={busy}
              onAdd={() => setDialog({ kind: 'round', round: null, opening: Date.now() })}
              onEdit={(round) => setDialog({ kind: 'round', round, opening: Date.now() })}
              onResult={(round) => setDialog({ kind: 'roundResult', round })}
              onCancel={(round) => setDialog({ kind: 'roundCancel', round })}
            />
          ) : null
        }
        main={
          <>
            <ApplicantCard app={app} />
            <AnswersCard app={app} />
            <NotesCard app={app} busy={busy} canAdd={review && !archived} readOnlyReason={archived ? t('recruitment.application.reasons.archived') : t('recruitment.application.notes.readOnly')} write={write} />
          </>
        }
        aside={
          <>
            <RatingCard app={app} busy={busy} canRate={review && !archived} readOnlyReason={archived ? t('recruitment.application.reasons.archived') : t('recruitment.application.rating.readOnly')} write={write} />
            <OthersCard app={app} recruitmentHref={recruitmentHref} />
          </>
        }
      />

      <RoundDialog
        key={dialog?.kind === 'round' ? dialog.opening : 'round'}
        open={dialog?.kind === 'round'}
        onOpenChange={(open) => !open && setDialog(null)}
        reference={app.reference}
        round={dialog?.kind === 'round' ? dialog.round : null}
        onSubmit={(body) => {
          const editing = dialog?.kind === 'round' ? dialog.round : null;
          return editing
            ? write(UPDATE_ROUND(app.id, editing.id, { ...body, version: editing.version }), t('recruitment.application.rounds.done.saved'))
            : write(ADD_ROUND(app.id, body), t('recruitment.application.rounds.done.added', { reference: app.reference }));
        }}
      />
      <RoundResultDialog
        open={dialog?.kind === 'roundResult'}
        onOpenChange={(open) => !open && setDialog(null)}
        round={dialog?.kind === 'roundResult' ? dialog.round : null}
        onSubmit={(result) =>
          dialog?.kind === 'roundResult'
            ? write(SET_ROUND_RESULT(app.id, dialog.round.id, result, dialog.round.version), t('recruitment.application.rounds.done.result'))
            : Promise.resolve(false)
        }
      />
      <CancelRoundDialog
        open={dialog?.kind === 'roundCancel'}
        onOpenChange={(open) => !open && setDialog(null)}
        round={dialog?.kind === 'roundCancel' ? dialog.round : null}
        onConfirm={() =>
          dialog?.kind === 'roundCancel'
            ? write(CANCEL_ROUND(app.id, dialog.round.id, dialog.round.version), t('recruitment.application.rounds.done.cancelled'))
            : Promise.resolve(false)
        }
      />

      <ConfirmDialog
        open={dialog?.kind === 'hired'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t('recruitment.application.confirm.hiredTitle', { reference: app.reference })}
        description={t('recruitment.application.confirm.hiredBody')}
        confirmLabel={t('recruitment.application.actions.forward.HIRED')}
        onConfirm={() =>
          write(
            MOVE_APPLICATION(app.id, { fromStage: app.stage, toStage: ApplicationStage.HIRED }),
            t('recruitment.application.done.move', { reference: app.reference, stage: t('recruitment.stage.HIRED') }),
          )
        }
      />
      <ConfirmDialog
        open={dialog?.kind === 'withdraw'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t('recruitment.application.confirm.withdrawTitle', { reference: app.reference })}
        description={t('recruitment.application.confirm.withdrawBody')}
        confirmLabel={t('recruitment.application.actions.withdraw')}
        tone="destructive"
        onConfirm={() => write(WITHDRAW_APPLICATION(app.id, app.stage), t('recruitment.application.done.withdraw', { reference: app.reference }))}
      />
      <ConfirmDialog
        open={dialog?.kind === 'reopen'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t('recruitment.application.confirm.reopenTitle', { reference: app.reference })}
        description={t('recruitment.application.confirm.reopenBody', {
          stage: app.decidedFromStage ? t(`recruitment.stage.${app.decidedFromStage}`) : t('recruitment.stage.NEW'),
        })}
        confirmLabel={t('recruitment.application.actions.reopen')}
        onConfirm={() => write(REOPEN_APPLICATION(app.id, app.stage), t('recruitment.application.done.reopen', { reference: app.reference }))}
      />
      <RejectDialog app={app} open={dialog?.kind === 'reject'} onOpenChange={(open) => !open && setDialog(null)} write={write} />
      <DeleteNowDialog app={app} open={dialog?.kind === 'deleteNow'} onOpenChange={(open) => !open && setDialog(null)} write={write} />
      <LinkEmployeeDialog
        app={app}
        open={dialog?.kind === 'linkEmployee'}
        onOpenChange={(open) => !open && setDialog(null)}
        onLinked={() => startReload(() => router.refresh())}
        onStale={setStale}
      />
    </div>
  );
}

/**
 * The page's layout: on a phone the stage and its actions come first, then the applicant, answers
 * and notes, then the ratings and other applications; from `lg` the applicant's cards on the start
 * side and the stage over the ratings on the end side.
 */
function ApplicationColumns({
  stage,
  rounds,
  main,
  aside,
  busy,
}: {
  stage: ReactNode;
  /** The interview rounds, under the stage (absent before Interview). */
  rounds?: ReactNode;
  main: ReactNode;
  aside: ReactNode;
  busy?: boolean;
}) {
  return (
    <div aria-busy={busy || undefined} className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:grid-rows-[auto_1fr]">
      <div className="flex min-w-0 flex-col gap-5 lg:col-start-2 lg:row-start-1">
        {stage}
        {rounds}
      </div>
      <div className="flex min-w-0 flex-col gap-5 lg:col-start-1 lg:row-span-2 lg:row-start-1">{main}</div>
      <div className="flex min-w-0 flex-col gap-5 lg:col-start-2 lg:row-start-2">{aside}</div>
    </div>
  );
}

type Write = (request: Promise<ApiResult<unknown>>, done: string) => Promise<boolean>;

/** Reject one: a reason (Other needs a note, G-7) and the stage the page showed. */
function RejectDialog({ app, open, onOpenChange, write }: { app: Application; open: boolean; onOpenChange: (open: boolean) => void; write: Write }) {
  const { t } = useTranslation();
  const { reasons, labels } = useRejectReasons();
  async function submit({ reason, note }: { reason: string; note: string | null }): Promise<ReasonOutcome> {
    const body: ApplicationRejectInput = { fromStage: app.stage, reason: reason as RejectionReason, note };
    await write(REJECT_APPLICATION(app.id, body), t('recruitment.reject.done', { reference: app.reference }));
    // Done, stale (the notice says it) or refused (its toast): the dialog closes either way.
    return { ok: true };
  }
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('recruitment.reject.titleOne', { reference: app.reference })}
      description={t('recruitment.reject.body')}
      reasons={reasons}
      otherReason={RejectionReason.OTHER}
      noteMax={RECRUITMENT_LIMITS.rejectionNoteMax}
      labels={labels}
      submitLabel={t('recruitment.reject.submit')}
      onSubmit={submit}
    />
  );
}

/** Delete now (G-23): a rejected or withdrawn application, for the applicant's request or a mistake. */
function DeleteNowDialog({ app, open, onOpenChange, write }: { app: Application; open: boolean; onOpenChange: (open: boolean) => void; write: Write }) {
  const { t } = useTranslation();
  async function submit({ reason, note }: { reason: string; note: string | null }): Promise<ReasonOutcome> {
    const body: ApplicationDeleteNowInput = { reason: reason as ApplicationDeleteNowInput['reason'], note };
    await write(DELETE_APPLICATION_NOW(app.id, body), t('recruitment.application.done.deleteNow', { reference: app.reference }));
    return { ok: true };
  }
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('recruitment.application.deleteNow.title', { reference: app.reference })}
      description={t('recruitment.application.deleteNow.body')}
      reasons={DELETE_NOW_REASONS.map((value) => ({ value, label: t(`recruitment.deletionReason.${value}`) }))}
      otherReason={ApplicationDeletionReason.OTHER}
      noteMax={RECRUITMENT_LIMITS.deletionNoteMax}
      labels={{
        reason: t('recruitment.application.deleteNow.reason'),
        reasonPlaceholder: t('recruitment.application.deleteNow.reasonPlaceholder'),
        note: t('recruitment.application.deleteNow.note'),
        noteHint: t('recruitment.application.deleteNow.noteHint'),
        noteRequired: t('recruitment.reject.noteRequired'),
      }}
      submitLabel={t('recruitment.application.deleteNow.submit')}
      onSubmit={submit}
    />
  );
}

/** The applicant: contact, national ID, their note, the language, when, the consent and the CV. */
function ApplicantCard({ app }: { app: Application }) {
  const { t, locale } = useTranslation();
  const none = t('recruitment.application.fields.none');
  return (
    <FactsCard title={t('recruitment.application.sections.applicant')} testId="applicant">
      <Facts>
        <Fact label={t('recruitment.application.fields.email')}>
          {app.email ? (
            <bdi dir="ltr" className="break-all">
              {app.email}
            </bdi>
          ) : (
            none
          )}
        </Fact>
        <Fact label={t('recruitment.application.fields.phone')}>
          {app.phone ? (
            <bdi dir="ltr" className="tabular">
              {app.phone}
            </bdi>
          ) : (
            none
          )}
        </Fact>
        <Fact label={t('recruitment.application.fields.nationalId')}>
          {app.nationalId ? (
            <bdi dir="ltr" className="tabular">
              {app.nationalId}
            </bdi>
          ) : (
            none
          )}
        </Fact>
        <Fact label={t('recruitment.application.fields.language')}>
          {app.language === 'ar' || app.language === 'en' ? t(`recruitment.application.languages.${app.language}`) : app.language}
        </Fact>
        <Fact label={t('recruitment.application.fields.applied')}>{formatDateTime(app.appliedAt, locale)}</Fact>
        {app.appliedAgainCount > 0 && app.appliedAgainAt ? (
          <Fact label={t('recruitment.application.fields.appliedAgain')}>
            {t('recruitment.applications.appliedAgain', { count: formatCount(app.appliedAgainCount), date: dayOf(app.appliedAgainAt, locale) })}
          </Fact>
        ) : null}
        <Fact label={t('recruitment.application.fields.consent')} wide>
          {t('recruitment.application.consentLine', { version: app.privacyNoticeVersion, when: formatDateTime(app.consentAt, locale) })}
        </Fact>
        {app.note ? (
          <Fact label={t('recruitment.application.fields.note')} wide>
            <span className="font-normal whitespace-pre-line">{app.note}</span>
          </Fact>
        ) : null}
        <Fact label={t('recruitment.application.fields.cv')} wide>
          <span className="flex flex-col gap-1">
            <CvLink app={app} />
            {app.cv ? <span className="text-xs font-normal text-muted-foreground">{t('recruitment.application.cv.recorded')}</span> : null}
          </span>
        </Fact>
      </Facts>
    </FactsCard>
  );
}

/** The answers, each under its question as the job has it now. */
function AnswersCard({ app }: { app: Application }) {
  const { t, locale } = useTranslation();
  return (
    <FactsCard title={t('recruitment.application.sections.answers')} testId="answers">
      {app.answers.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('recruitment.application.noAnswers')}</p>
      ) : (
        <dl className="flex flex-col gap-2.5">
          {app.answers.map((a) => {
            const value =
              a.valueBool !== null ? t(a.valueBool ? 'recruitment.application.yes' : 'recruitment.application.no') : a.valueText?.trim() ? a.valueText : null;
            return (
              <div key={a.questionId} className="flex flex-col gap-1 rounded-xl bg-muted px-3.5 py-2.5">
                <dt className="text-xs text-muted-foreground">{locale === 'ar' ? a.labelAr || a.labelEn : a.labelEn || a.labelAr}</dt>
                <dd className={cn('text-sm break-words whitespace-pre-line', value ? 'font-semibold' : 'text-muted-foreground')}>
                  {value ?? t('recruitment.application.noAnswer')}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </FactsCard>
  );
}

/**
 * The stage: where it is, who moved it there and when, a decided one's reason, Hired's employee record, and the actions — each greyed with its reason when it
 * doesn't apply now (never a button that refuses on click).
 */
function StageCard({
  app,
  abilities,
  manage,
  running,
  busy,
  onRun,
  hired,
}: {
  app: Application;
  abilities: ApplicationAbility[];
  manage: boolean;
  running: string | null;
  /** A write or its refresh is under way: every action is greyed until the page shows the result. */
  busy: boolean;
  onRun: (ability: ApplicationAbility) => void;
  /** A Hired application's employee record, or the ways to make one (`HiredEmployee`). */
  hired?: ReactNode;
}) {
  const { t, locale } = useTranslation();
  const reasonId = useId();
  const stageLine = app.stageChange
    ? app.stageChange.by
      ? t('recruitment.application.stageLine.byPerson', { name: app.stageChange.by, when: formatDateTime(app.stageChange.at, locale) })
      : t('recruitment.application.stageLine.at', { when: formatDateTime(app.stageChange.at, locale) })
    : t('recruitment.application.stageLine.received', { when: formatDateTime(app.appliedAt, locale) });
  const decidedDate = app.decidedAt ? dayOf(app.decidedAt, locale) : null;
  return (
    <FactsCard title={t('recruitment.application.sections.stage')} testId="stage-card" measure="tight">
      <div className="flex flex-col gap-1.5">
        <span className="self-start">
          <StagePill stage={app.stage} />
        </span>
        <p className="text-sm text-muted-foreground">{stageLine}</p>
      </div>

      {app.stage === ApplicationStage.REJECTED && decidedDate ? (
        <ul className="flex flex-col gap-1 text-sm">
          <li className="font-semibold">
            {t('recruitment.application.decided.REJECTED', {
              date: decidedDate,
              reason: app.rejectionReason ? t(`recruitment.rejectionReason.${app.rejectionReason}`) : '',
            })}
          </li>
          {app.decidedFromStage ? <li>{t('recruitment.application.decided.fromStage', { stage: t(`recruitment.stage.${app.decidedFromStage}`) })}</li> : null}
          {app.rejectionNote ? <li className="break-words whitespace-pre-line">{t('recruitment.application.decided.rejectionNote', { note: app.rejectionNote })}</li> : null}
        </ul>
      ) : null}
      {app.stage === ApplicationStage.WITHDRAWN && decidedDate ? (
        <ul className="flex flex-col gap-1 text-sm">
          <li className="font-semibold">{t('recruitment.application.decided.WITHDRAWN', { date: decidedDate })}</li>
          {app.decidedFromStage ? <li>{t('recruitment.application.decided.fromStage', { stage: t(`recruitment.stage.${app.decidedFromStage}`) })}</li> : null}
        </ul>
      ) : null}
      {app.stage === ApplicationStage.HIRED ? (
        <>
          {decidedDate ? <p className="text-sm font-semibold">{t('recruitment.application.decided.HIRED', { date: decidedDate })}</p> : null}
          {hired}
        </>
      ) : null}

      {abilities.length ? (
        <ul aria-label={t('recruitment.application.actions.label')} data-testid="stage-actions" className="flex flex-col gap-2">
          {abilities.map((ability) => {
            const destructive = ability.kind === 'reject' || ability.kind === 'deleteNow' || ability.kind === 'withdraw';
            const primary = ability.kind === 'move' && !ability.back;
            const describedBy = ability.blocked ? `${reasonId}-${ability.id}` : undefined;
            return (
              <li key={ability.id} className="flex flex-col gap-1">
                <Button
                  variant={ability.blocked ? 'secondary' : primary ? 'primary' : destructive ? 'destructive-outline' : 'secondary'}
                  className="w-full cursor-pointer justify-center"
                  disabled={Boolean(ability.blocked) || (busy && running !== ability.id)}
                  loading={running === ability.id}
                  aria-describedby={describedBy}
                  data-action={ability.id}
                  onClick={() => onRun(ability)}
                >
                  {abilityLabel(ability, t)}
                </Button>
                {ability.blocked ? (
                  <p id={describedBy} className="text-xs text-muted-foreground">
                    {t(`recruitment.application.reasons.${ability.blocked}`)}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : !manage ? (
        <p className="text-sm text-muted-foreground">{t('recruitment.application.actions.readOnly')}</p>
      ) : null}
    </FactsCard>
  );
}

/** Notes: oldest first, each with its author and time; one more can be added, none edited (G-…). */
function NotesCard({ app, busy: pageBusy, canAdd, readOnlyReason, write }: { app: Application; busy: boolean; canAdd: boolean; readOnlyReason: string; write: Write }) {
  const { t, locale } = useTranslation();
  const fieldId = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const trimmed = text.trim();
  const tooLong = text.length > RECRUITMENT_LIMITS.noteMax;

  async function add(event: React.FormEvent) {
    event.preventDefault();
    if (!trimmed || tooLong || busy) return;
    setBusy(true);
    try {
      if (await write(ADD_APPLICATION_NOTE(app.id, trimmed), t('recruitment.application.done.note'))) setText('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <FactsCard title={t('recruitment.application.sections.notes')} testId="notes">
      <p className="text-xs text-muted-foreground">{t('recruitment.application.notes.appendOnly')}</p>
      {app.notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('recruitment.application.notes.empty')}</p>
      ) : (
        <ol data-testid="notes-list" className="flex flex-col gap-2.5">
          {app.notes.map((note) => (
            <li key={note.id} className="flex flex-col gap-1 rounded-xl bg-muted px-3.5 py-2.5">
              <span className="text-xs text-muted-foreground">{t('recruitment.application.notes.by', { name: note.authorName, when: formatDateTime(note.createdAt, locale) })}</span>
              <p className="text-sm break-words whitespace-pre-line">{note.text}</p>
            </li>
          ))}
        </ol>
      )}
      {canAdd ? (
        <form onSubmit={(e) => void add(e)} className="flex flex-col gap-2">
          <label htmlFor={fieldId} className="text-sm font-semibold">
            {t('recruitment.application.notes.label')}
          </label>
          <textarea
            id={fieldId}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            placeholder={t('recruitment.application.notes.placeholder')}
            disabled={busy}
            aria-invalid={tooLong || undefined}
            className="min-h-20 w-full rounded-xl border border-input bg-card px-3.5 py-2.5 text-base focus-visible:outline-3 focus-visible:outline-ring/55 md:text-sm"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={cn('text-xs', tooLong ? 'font-semibold text-destructive-ink' : 'text-muted-foreground')} dir="auto">
              {tooLong ? t('recruitment.application.notes.tooLong') : t('ui.form.counter', { count: text.length, max: RECRUITMENT_LIMITS.noteMax })}
            </span>
            <Button type="submit" size="sm" className="cursor-pointer" loading={busy} disabled={!trimmed || tooLong || pageBusy}>
              {t('recruitment.application.notes.submit')}
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">{readOnlyReason}</p>
      )}
    </FactsCard>
  );
}

/** Your own 1–5 stars (press one to set it, Clear to remove), the average and the count, and everyone's. */
function RatingCard({ app, busy: pageBusy, canRate, readOnlyReason, write }: { app: Application; busy: boolean; canRate: boolean; readOnlyReason: string; write: Write }) {
  const { t, locale } = useTranslation();
  const [busy, setBusy] = useState<number | 'clear' | null>(null);
  const mine = app.ratings.mine;

  async function rate(stars: number | null) {
    if (busy !== null || stars === mine) return;
    setBusy(stars ?? 'clear');
    try {
      await write(RATE_APPLICATION(app.id, stars), t(stars === null ? 'recruitment.application.done.ratingCleared' : 'recruitment.application.done.rating'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <FactsCard title={t('recruitment.application.sections.rating')} testId="rating">
      <p data-testid="rating-summary" className="text-sm">
        {app.ratings.average !== null && app.ratings.count > 0 ? (
          <span className="font-semibold">{t('recruitment.application.rating.average', { average: app.ratings.average.toFixed(1) })} </span>
        ) : null}
        <span className="text-muted-foreground">{t('recruitment.application.rating.count', { count: formatCount(app.ratings.count) })}</span>
      </p>
      {canRate ? (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold" id={`rating-${app.id}`}>
            {t('recruitment.application.rating.yours')}
          </span>
          <div role="group" aria-labelledby={`rating-${app.id}`} className="flex flex-wrap items-center gap-1">
            {[1, 2, 3, 4, 5].map((n) => {
              const on = mine !== null && n <= mine;
              return (
                <button
                  key={n}
                  type="button"
                  aria-label={t('recruitment.application.rating.star', { count: formatCount(n) })}
                  aria-pressed={mine === n}
                  disabled={busy !== null || pageBusy}
                  onClick={() => void rate(n)}
                  className={cn(
                    'tap-target inline-flex size-11 cursor-pointer items-center justify-center rounded-lg focus-visible:outline-3 focus-visible:outline-ring/55 disabled:cursor-progress pointer-fine:size-9',
                    on ? 'text-accent-ink' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <RatingStarIcon className="size-6" weight={on ? 'fill' : 'duotone'} />
                </button>
              );
            })}
            {mine !== null ? (
              <Button variant="ghost" size="sm" className="cursor-pointer" loading={busy === 'clear'} disabled={busy !== null || pageBusy} onClick={() => void rate(null)}>
                <CloseIcon />
                {t('recruitment.application.rating.clear')}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{readOnlyReason}</p>
      )}
      {app.ratings.items.length ? (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-xs text-muted-foreground">{t('recruitment.application.rating.items')}</h3>
          <ul data-testid="rating-items" className="flex flex-col gap-1">
            {app.ratings.items.map((r) => (
              <li key={r.userId} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{r.name}</span>
                <span className="shrink-0 font-semibold whitespace-nowrap" title={formatDateTime(r.updatedAt, locale)}>
                  {t('recruitment.application.rating.star', { count: formatCount(r.stars) })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </FactsCard>
  );
}

/** Other applications by the same email or phone, to jobs the reader may see. */
function OthersCard({ app, recruitmentHref }: { app: Application; recruitmentHref: string }) {
  const { t, locale } = useTranslation();
  return (
    <FactsCard title={t('recruitment.application.sections.others')} testId="other-applications">
      {app.otherApplications.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('recruitment.application.others.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {app.otherApplications.map((o) => (
            <li key={o.id} className="flex flex-col gap-1 rounded-xl bg-muted px-3.5 py-2.5">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <Link href={`${recruitmentHref}/applications/${o.id}`} className="font-semibold text-primary hover:underline" dir="ltr">
                  {o.reference}
                </Link>
                <StagePill stage={o.stage} />
              </span>
              <span className="text-sm text-muted-foreground">{t('recruitment.application.others.line', { job: jobTitle(o.job, { t, locale }), date: dayOf(o.appliedAt, locale) })}</span>
            </li>
          ))}
        </ul>
      )}
    </FactsCard>
  );
}

/** A deleted application: its reference, when and why; the personal details are gone. */
function DeletedApplication({ app, recruitmentHref }: { app: Application; recruitmentHref: string }) {
  const { t, locale } = useTranslation();
  const date = app.deletedAt ? dayOf(app.deletedAt, locale) : '';
  const line =
    app.deletionReason === ApplicationDeletionReason.RETENTION_RULE || !app.deletionReason
      ? t('recruitment.application.deletedLine.retention', { reference: app.reference, date })
      : t('recruitment.application.deletedLine.withReason', {
          reference: app.reference,
          date,
          reason: [t(`recruitment.deletionReason.${app.deletionReason}`), app.deletionNote].filter(Boolean).join(' — '),
        });
  return (
    <section data-testid="deleted-application" className="flex flex-col gap-2 rounded-3xl bg-card p-5 shadow-card md:p-6">
      <h2 className="font-display text-lg font-extrabold">{t('recruitment.application.deletedTitle')}</h2>
      <p className="text-sm font-semibold break-words">{line}</p>
      <p className="text-sm text-muted-foreground">{t('recruitment.application.deletedBody')}</p>
      <Link href={`${recruitmentHref}/jobs/${app.job.id}`} className="self-start text-sm font-semibold text-primary hover:underline">
        {jobTitle(app.job, { t, locale })}
      </Link>
    </section>
  );
}

/** The application tab while it loads: the same cards, their lines as bars. */
/**
 * The stage card while the application loads, drawn as a New application's (most are) for this
 * reader: a manager's bars — Shortlist, Reject, Mark withdrawn, Reopen greyed with its reason, and
 * Delete now (with Settings → edit) greyed with its — or the read-only line. The reasons are the real
 * words, hidden, so they wrap as the loaded ones do (the skeleton check holds this card to ±4px).
 */
function StageCardSkeleton() {
  const { t } = useTranslation();
  const can = useCan();
  const manage = can(['recruitment.applications.view', 'recruitment.applications.manage']);
  const deleteNow = can(['recruitment.applications.manage', 'recruitment.settings.edit']);
  const abilities = applicationAbilities(
    {
      stage: ApplicationStage.NEW,
      deletedAt: null,
      employeeId: null,
      actions: { moves: [ApplicationStage.SHORTLISTED], reject: true, withdraw: true, reopen: false, deleteNow: false, createEmployee: false, rounds: false, roundsBlocked: 'NOT_AT_INTERVIEW' },
      job: { status: JobStatus.OPEN },
    },
    { manage, deleteNow },
  );
  return (
    <FactsCard title={t('recruitment.application.sections.stage')} measure="tight">
      <div className="flex flex-col gap-1.5">
        <span className="self-start">
          <SkeletonPill>{t('recruitment.stage.NEW')}</SkeletonPill>
        </span>
        <SkeletonText className="text-sm" width="w-48" />
      </div>
      {abilities.length ? (
        <ul className="flex flex-col gap-2">
          {abilities.map((ability) => (
            <li key={ability.id} className="flex flex-col gap-1">
              <Skeleton className="h-11 w-full rounded-lg" />
              {ability.blocked ? (
                <p className="text-xs">
                  <SkeletonProse>{t(`recruitment.application.reasons.${ability.blocked}`)}</SkeletonProse>
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">
          <SkeletonProse>{t('recruitment.application.actions.readOnly')}</SkeletonProse>
        </p>
      )}
    </FactsCard>
  );
}

export function ApplicationViewSkeleton() {
  const { t } = useTranslation();
  const card = (title: string, rows: number, testId?: string) => (
    <FactsCard title={title} testId={testId}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex flex-col gap-1 rounded-xl bg-muted px-3.5 py-2.5">
            <SkeletonText className="text-xs" width="w-16" />
            <SkeletonText className="text-sm" width={i % 2 ? 'w-28' : 'w-40'} />
          </div>
        ))}
      </div>
    </FactsCard>
  );
  return (
    <ApplicationColumns
      busy
      stage={<StageCardSkeleton />}
      main={
        <>
          {card(t('recruitment.application.sections.applicant'), 6)}
          {card(t('recruitment.application.sections.answers'), 2)}
          {card(t('recruitment.application.sections.notes'), 1)}
        </>
      }
      aside={
        <>
          {card(t('recruitment.application.sections.rating'), 1)}
          {card(t('recruitment.application.sections.others'), 1)}
        </>
      }
    />
  );
}

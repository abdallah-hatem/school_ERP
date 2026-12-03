'use client';

import { ErrorCode, IN_PROGRESS_STAGES, RECRUITMENT_LIMITS, RejectionReason, type ApplicationStage, type IsoDate, type JobListItem, type Uuid } from '@school-erp/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { handleResponse } from '@/lib/handleResponse';
import { useCan } from '@/core/auth';
import { callApi } from '@/lib/callApi';
import type { ApiResult } from '@/lib/types';
import { RowActions, type RowAction } from '@/shared/components/data-table/row-actions';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import {
  ApproveIcon,
  CancelledIcon,
  ContractEndIcon,
  CopyIcon,
  EditIcon,
  RemoveIcon,
  RestoreIcon,
  RetireIcon,
  type AppIcon,
} from '@/shared/components/ui/icons';
import { formatCount, formatDate } from '@/shared/lib/format';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { ARCHIVE_JOB, CLOSE_JOB, COPY_JOB, DELETE_JOB, GET_IN_PROGRESS_APPLICATIONS, PUBLISH_JOB } from '../apis';
import { blockedReason, isStale, jobAbilities, jobErrorText, jobTitle, type JobActionId } from '../lib/job-text';
import { BulkRejectDialog } from './bulk-reject-dialog';
import { ReopenJobDialog } from './reopen-job-dialog';

type Confirmable = 'publish' | 'close' | 'archive' | 'delete';

const ICONS: Record<JobActionId, AppIcon> = {
  edit: EditIcon,
  publish: ApproveIcon,
  close: ContractEndIcon,
  reopen: RestoreIcon,
  rejectRemaining: CancelledIcon,
  archive: RetireIcon,
  copy: CopyIcon,
  delete: RemoveIcon,
};

const WRITES = { publish: PUBLISH_JOB, close: CLOSE_JOB, archive: ARCHIVE_JOB, delete: DELETE_JOB } as const;

/**
 * One job's actions behind its ⋯ (spec → Status; the time walk's "Actions shown"): only those its
 * status allows, only for `recruitment.jobs.manage`. An action that applies but can't run yet
 * (Publish with a missing field, Archive with applications in progress) shows disabled with the
 * reason. Publish, Close, Archive and Delete confirm first; Reopen asks for the deadline; Copy
 * makes the draft and opens it. A refusal stays in its dialog; a stale one (someone changed the
 * job since this page loaded) goes to `onStale`, which names who and when and offers Reload.
 */
export function JobActions({
  job,
  today,
  basePath,
  onStale,
  label,
}: {
  job: JobListItem;
  /** The school's today (`YYYY-MM-DD`, Cairo). */
  today: IsoDate;
  /** `/en/recruitment/jobs`. */
  basePath: string;
  onStale: (message: string) => void;
  /** The ⋯'s accessible name; default "Actions for <title>" (a row's). */
  label?: string;
}) {
  const { t, has, locale } = useTranslation();
  const can = useCan();
  const router = useRouter();
  const [confirm, setConfirm] = useState<Confirmable | null>(null);
  const [reopening, setReopening] = useState(false);
  const [copying, setCopying] = useState(false);
  // "Reject the remaining N": the applications in progress, read when chosen, then the bulk dialog.
  const [remaining, setRemaining] = useState<{ id: Uuid; fromStage: ApplicationStage }[] | null>(null);
  const [loadingRemaining, setLoadingRemaining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = jobTitle(job, { t, locale });
  const editHref = `${basePath}/${job.id}/edit`;
  const abilities = jobAbilities(job, {
    manage: can(['recruitment.jobs.view', 'recruitment.jobs.manage']),
    rejectApplications: can(['recruitment.applications.view', 'recruitment.applications.manage']),
    today,
  });
  if (abilities.length === 0) return null;

  /**
   * A refusal. The job changed since the list loaded — its status moved on, or (Publish) a colleague
   * emptied a field the list said was there — closes the dialog and shows the list's notice with
   * Reload: Confirm is never left to be pressed again. Anything else stays in the dialog.
   */
  function refused(res: ApiResult<unknown>): boolean {
    const failure = res as { error?: unknown; message?: unknown; params?: unknown };
    if (isStale(failure)) {
      onStale(jobErrorText(failure, { t, has, locale }));
      return true;
    }
    if (failure.error === ErrorCode.VALIDATION_FAILED || failure.error === ErrorCode.JOB_DEADLINE_PASSED) {
      onStale(t('recruitment.jobs.stale.generic'));
      return true;
    }
    setError(jobErrorText(failure, { t, has, locale }));
    return false;
  }

  async function run(action: Confirmable): Promise<boolean> {
    setError(null);
    const res = await callApi(WRITES[action](job.id) as Promise<ApiResult<unknown>>, {
      showErrorToast: false,
      showSuccessToast: true,
      successMessage: t(`recruitment.jobs.done.${action}`, { title }),
    });
    if (res.unauthorized) return false;
    if (res.success) {
      router.refresh();
      return true;
    }
    return refused(res);
  }

  async function copy() {
    if (copying) return;
    setCopying(true);
    try {
      const res = await callApi(COPY_JOB(job.id), {
        showErrorToast: false,
        showSuccessToast: true,
        successMessage: t('recruitment.jobs.done.copy', { title }),
      });
      if (res.unauthorized) return;
      // The copy is a draft with no deadline: it opens in the form, to be checked and published.
      if (res.success && res.data) router.push(`${basePath}/${res.data.id}/edit`);
      // Copy works from any status: a refusal means the job is gone or out of reach since the list loaded.
      else if (!res.success) onStale(isStale(res) ? jobErrorText(res, { t, has, locale }) : t('recruitment.jobs.stale.generic'));
    } finally {
      setCopying(false);
    }
  }

  /** Reads every application still in progress (each with its stage), then opens the bulk reject dialog. */
  async function rejectRemaining() {
    if (loadingRemaining) return;
    setLoadingRemaining(true);
    try {
      const res = await GET_IN_PROGRESS_APPLICATIONS(job.id, IN_PROGRESS_STAGES, RECRUITMENT_LIMITS.bulkRejectMax);
      if (!res.success) onStale(t('recruitment.jobs.rejectRemaining.loadFailed'));
      else if (res.items.length === 0) onStale(t('recruitment.jobs.stale.generic'));
      else setRemaining(res.items);
    } finally {
      setLoadingRemaining(false);
    }
  }

  /** After the rejection: archive. A refusal now (a hire without its employee record) is said in the notice. */
  async function archiveAfterReject(rejected: number) {
    const res = await callApi(ARCHIVE_JOB(job.id) as Promise<ApiResult<unknown>>, { showErrorToast: false });
    if (res.unauthorized) return;
    if (res.success) {
      await handleResponse({
        response: res,
        showSuccessToast: true,
        successMessage: t('recruitment.jobs.rejectRemaining.done', { count: formatCount(rejected), title }),
      });
    } else {
      onStale(t('recruitment.jobs.rejectRemaining.archiveFailed', { reason: jobErrorText(res, { t, has, locale }) }));
    }
    router.refresh();
  }

  const actions: RowAction[] = abilities.map(({ id, blocked }) => ({
    id,
    label: id === 'rejectRemaining' ? t('recruitment.jobs.actions.rejectRemaining', { count: formatCount(job.applications.inProgress) }) : t(`recruitment.jobs.actions.${id}`),
    icon: ICONS[id],
    destructive: id === 'delete' || id === 'archive' || id === 'rejectRemaining',
    disabledReason: blocked ? blockedReason(blocked, { t, locale }) : undefined,
    ...(id === 'edit'
      ? { href: editHref }
      : {
          onSelect: () => {
            setError(null);
            if (id === 'copy') void copy();
            else if (id === 'reopen') setReopening(true);
            else if (id === 'rejectRemaining') void rejectRemaining();
            else setConfirm(id);
          },
        }),
  }));

  const deadline = job.deadline ? formatDate(job.deadline, locale) : null;
  const bodies: Record<Confirmable, string> = {
    publish: deadline ? t('recruitment.jobs.confirm.publishUntil', { date: deadline }) : t('recruitment.jobs.confirm.publishOpenEnded'),
    close: t('recruitment.jobs.confirm.closeBody'),
    archive: t('recruitment.jobs.confirm.archiveBody'),
    delete: t('recruitment.jobs.confirm.deleteBody'),
  };

  return (
    <>
      <RowActions label={label ?? t('ui.table.actionsFor', { name: title })} actions={actions} busy={copying || loadingRemaining} />
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirm(null);
            setError(null);
          }
        }}
        title={confirm ? t(`recruitment.jobs.confirm.${confirm}Title`, { title }) : ''}
        description={
          confirm ? (
            <>
              {bodies[confirm]}
              {error ? (
                <span role="alert" className="mt-3 block rounded-xl bg-destructive-soft px-3.5 py-2.5 font-semibold text-destructive-ink">
                  {error}
                </span>
              ) : null}
            </>
          ) : null
        }
        tone={confirm === 'delete' || confirm === 'archive' ? 'destructive' : 'primary'}
        confirmLabel={confirm ? t(`recruitment.jobs.confirm.${confirm}`) : undefined}
        onConfirm={() => (confirm ? run(confirm) : false)}
      />
      {remaining ? (
        <BulkRejectDialog
          open
          onOpenChange={(open) => {
            if (!open) setRemaining(null);
          }}
          jobId={job.id}
          items={remaining}
          defaultReason={RejectionReason.POSITION_FILLED}
          title={t('recruitment.jobs.rejectRemaining.title', { count: formatCount(remaining.length), title })}
          description={t('recruitment.jobs.rejectRemaining.body')}
          submitLabel={t('recruitment.jobs.rejectRemaining.submit')}
          successMessage={() => null}
          onDone={(result) => archiveAfterReject(result.rejected)}
        />
      ) : null}
      <ReopenJobDialog
        open={reopening}
        onOpenChange={setReopening}
        job={job}
        title={title}
        today={today}
        onStale={(message) => {
          setReopening(false);
          onStale(message);
        }}
      />
    </>
  );
}

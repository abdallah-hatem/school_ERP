'use client';

import { ErrorCode, type IsoDate, type JobListItem } from '@school-erp/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useCan } from '@/core/auth';
import { callApi } from '@/lib/callApi';
import type { ApiResult } from '@/lib/types';
import { RowActions, type RowAction } from '@/shared/components/data-table/row-actions';
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog';
import {
  ApproveIcon,
  ContractEndIcon,
  CopyIcon,
  EditIcon,
  RemoveIcon,
  RestoreIcon,
  RetireIcon,
  type AppIcon,
} from '@/shared/components/ui/icons';
import { formatDate } from '@/shared/lib/format';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { ARCHIVE_JOB, CLOSE_JOB, COPY_JOB, DELETE_JOB, PUBLISH_JOB } from '../apis';
import { blockedReason, isStale, jobAbilities, jobErrorText, jobTitle, type JobActionId } from '../lib/job-text';
import { ReopenJobDialog } from './reopen-job-dialog';

type Confirmable = 'publish' | 'close' | 'archive' | 'delete';

const ICONS: Record<JobActionId, AppIcon> = {
  edit: EditIcon,
  publish: ApproveIcon,
  close: ContractEndIcon,
  reopen: RestoreIcon,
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
}: {
  job: JobListItem;
  /** The school's today (`YYYY-MM-DD`, Cairo). */
  today: IsoDate;
  /** `/en/recruitment/jobs`. */
  basePath: string;
  onStale: (message: string) => void;
}) {
  const { t, has, locale } = useTranslation();
  const can = useCan();
  const router = useRouter();
  const [confirm, setConfirm] = useState<Confirmable | null>(null);
  const [reopening, setReopening] = useState(false);
  const [copying, setCopying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = jobTitle(job, { t, locale });
  const editHref = `${basePath}/${job.id}/edit`;
  const abilities = jobAbilities(job, { manage: can(['recruitment.jobs.view', 'recruitment.jobs.manage']), today });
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

  const actions: RowAction[] = abilities.map(({ id, blocked }) => ({
    id,
    label: t(`recruitment.jobs.actions.${id}`),
    icon: ICONS[id],
    destructive: id === 'delete' || id === 'archive',
    disabledReason: blocked ? blockedReason(blocked, { t, locale }) : undefined,
    ...(id === 'edit'
      ? { href: editHref }
      : {
          onSelect: () => {
            setError(null);
            if (id === 'copy') void copy();
            else if (id === 'reopen') setReopening(true);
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
      <RowActions label={t('ui.table.actionsFor', { name: title })} actions={actions} busy={copying} />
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

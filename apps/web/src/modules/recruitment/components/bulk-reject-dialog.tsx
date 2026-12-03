'use client';

import {
  ErrorCode,
  REJECTION_REASONS,
  RECRUITMENT_LIMITS,
  RejectionReason,
  type ApplicationStage,
  type BulkRejectResult,
  type Uuid,
} from '@school-erp/shared';
import { callApi } from '@/lib/callApi';
import { handleResponse } from '@/lib/handleResponse';
import type { ApiResult } from '@/lib/types';
import { formatCount } from '@/shared/lib/format';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { BULK_REJECT_APPLICATIONS } from '../apis';
import { applicationErrorText, refusedReferences } from '../lib/application-text';
import { ReasonDialog, type ReasonOutcome } from './reason-dialog';

/** The reject reasons in their order, and the dialog's words, for one or many. */
export function useRejectReasons() {
  const { t } = useTranslation();
  return {
    reasons: REJECTION_REASONS.map((value) => ({ value, label: t(`recruitment.rejectionReason.${value}`) })),
    labels: {
      reason: t('recruitment.reject.reason'),
      reasonPlaceholder: t('recruitment.reject.reasonPlaceholder'),
      note: t('recruitment.reject.note'),
      noteHint: t('recruitment.reject.noteHint'),
      noteRequired: t('recruitment.reject.noteRequired'),
      refused: t('recruitment.reject.refusedLabel'),
    },
  };
}

/**
 * Bulk reject (G-5): one reason for every ticked application (or "the remaining N"), all or nothing.
 * More than 200 is never sent (the screens disable the button before; this refuses too). A refusal
 * stays in the dialog: some rows changed since the list loaded (409 `APPLICATIONS_NOT_REJECTABLE`,
 * naming their references — nothing rejected), one's own application among them, or too many.
 * Already-rejected rows are skipped by the API and counted in the toast.
 */
export function BulkRejectDialog({
  open,
  onOpenChange,
  jobId,
  items,
  title,
  description,
  submitLabel,
  defaultReason,
  successMessage,
  onDone,
  onRefused,
  send,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobId: Uuid;
  /** The ticked rows, each with the stage the list showed (sent as a bulk reject). */
  items: readonly { id: Uuid; fromStage: ApplicationStage }[];
  /** Sends something else with the reason instead (Reject the remaining); `items` is then only counted. */
  send?: (body: { reason: RejectionReason; note: string | null }) => Promise<ApiResult<{ rejected: number; skipped?: number }>>;
  title: string;
  description: string;
  submitLabel: string;
  defaultReason?: RejectionReason;
  /** The success toast for what the API answered (how many rejected, how many already were); none when it returns null. */
  successMessage: (result: BulkRejectResult) => string | null;
  /** After the rejection (the dialog closes): refresh, or go on to archive. */
  onDone: (result: BulkRejectResult) => void | Promise<void>;
  /**
   * A refusal that means the list is stale (the caller reloads when the dialog closes), with the
   * references the API named (409 `APPLICATIONS_NOT_REJECTABLE`), if any.
   */
  onRefused?: (references: string[]) => void;
}) {
  const { t, has, locale } = useTranslation();
  const { reasons, labels } = useRejectReasons();

  async function submit({ reason, note }: { reason: string; note: string | null }): Promise<ReasonOutcome> {
    if (items.length > RECRUITMENT_LIMITS.bulkRejectMax) {
      return { ok: false, message: t('recruitment.applications.bulk.tooMany', { count: formatCount(items.length) }) };
    }
    const body = { reason: reason as RejectionReason, note };
    const res = await callApi(
      (send ? send(body) : BULK_REJECT_APPLICATIONS(jobId, { items: [...items], ...body })) as Promise<ApiResult<{ rejected: number; skipped?: number }>>,
      { showErrorToast: false },
    );
    if (res.unauthorized) return { ok: true };
    if (res.success && res.data) {
      const result: BulkRejectResult = { rejected: res.data.rejected, skipped: res.data.skipped ?? 0 };
      const message = successMessage(result);
      if (message) await handleResponse({ response: res, showSuccessToast: true, successMessage: message });
      await onDone(result);
      return { ok: true };
    }
    const failure = res as { error?: unknown; message?: unknown; params?: unknown; data?: unknown };
    if (failure.error === ErrorCode.APPLICATIONS_NOT_REJECTABLE) {
      const references = refusedReferences(failure);
      onRefused?.(references);
      return { ok: false, message: t('recruitment.reject.refused', { count: formatCount(references.length) }), references };
    }
    if (failure.error === ErrorCode.SELECTION_TOO_LARGE) {
      return { ok: false, message: t('recruitment.applications.bulk.tooMany', { count: formatCount(items.length) }) };
    }
    onRefused?.([]);
    return { ok: false, message: applicationErrorText(failure, { t, has, locale }) };
  }

  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      reasons={reasons}
      defaultReason={defaultReason}
      otherReason={RejectionReason.OTHER}
      noteMax={RECRUITMENT_LIMITS.rejectionNoteMax}
      labels={labels}
      submitLabel={submitLabel}
      onSubmit={submit}
    />
  );
}

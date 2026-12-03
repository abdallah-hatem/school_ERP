'use client';

import type { IsoDate, JobListItem, JobStatus } from '@school-erp/shared';
import { Button } from '@/shared/components/ui/button';
import { RetryIcon, WarningIcon } from '@/shared/components/ui/icons';
import { SkeletonText } from '@/shared/components/ui/skeleton';
import { StatusPill } from '@/shared/components/ui/status-pill';
import { formatCount, formatDate } from '@/shared/lib/format';
import { cn } from '@/shared/lib/utils';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { deadlineState, plainTextBlocks, STATUS_LOOK } from '../lib/job-text';

/** A job's status as its pill: Draft, Open, Closed, Archived. */
export function JobStatusPill({ status }: { status: JobStatus }) {
  const { t } = useTranslation();
  const look = STATUS_LOOK[status];
  return (
    <StatusPill tone={look.tone} hollow={look.hollow}>
      {t(`recruitment.jobStatus.${status}`)}
    </StatusPill>
  );
}

/**
 * A job's deadline in two lines: the last day, then how many days are left (red at 7 or fewer),
 * "Deadline passed" on an Open job the nightly close hasn't reached yet, or — closed — when and how
 * it closed. No deadline: "Open until closed by hand".
 */
export function DeadlineCell({ job, today }: { job: Pick<JobListItem, 'status' | 'deadline' | 'closedAt' | 'closedHow'>; today: IsoDate }) {
  const { t, locale } = useTranslation();
  const state = deadlineState(job, today);
  const closed = job.status === 'CLOSED' && job.closedAt;
  let sub: { text: string; danger?: boolean } | null = null;
  if (closed && job.closedHow) sub = { text: t(`recruitment.closedHow.${job.closedHow}`) };
  else if (state.kind === 'none') sub = job.status === 'DRAFT' || job.status === 'OPEN' ? { text: t('recruitment.jobs.deadline.noneSub') } : null;
  else if (state.kind === 'passed') sub = { text: t('recruitment.jobs.deadline.passed'), danger: true };
  else if (state.kind === 'left')
    sub = {
      text: state.days === 0 ? t('recruitment.jobs.deadline.lastDay') : t('recruitment.jobs.deadline.daysLeft', { count: state.days }),
      danger: state.soon,
    };
  return (
    <span className="flex flex-col gap-0.5">
      <span className="tabular whitespace-nowrap">{job.deadline ? formatDate(job.deadline, locale) : t('recruitment.jobs.deadline.none')}</span>
      {sub ? (
        <span data-testid="deadline-sub" className={cn('text-xs', sub.danger ? 'font-bold text-destructive-ink' : 'text-muted-foreground')}>
          {sub.text}
        </span>
      ) : null}
    </span>
  );
}

/** The deadline cell's two lines while the list loads. */
export function DeadlineCellSkeleton() {
  return (
    <span className="flex flex-col gap-0.5">
      <SkeletonText width="w-24" />
      <SkeletonText className="text-xs" width="w-20" />
    </span>
  );
}

/** How many applications a job has, and how many are still in progress. */
export function ApplicationsCell({ counts }: { counts: JobListItem['applications'] }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-col gap-0.5">
      <span className="tabular font-bold">{t('recruitment.counts.applications', { count: formatCount(counts.total) })}</span>
      <span className="text-xs text-muted-foreground">{t('recruitment.jobs.applications.inProgress', { count: formatCount(counts.inProgress) })}</span>
    </span>
  );
}

export function ApplicationsCellSkeleton() {
  return (
    <span className="flex flex-col gap-0.5">
      <SkeletonText width="w-24" />
      <SkeletonText className="text-xs" width="w-20" />
    </span>
  );
}

/**
 * A job's plain text as the website shows it: paragraphs and "- " bullets, in the text's own
 * language and direction. Nothing is rendered as HTML.
 */
export function JobTextPreview({ text, lang, className }: { text: string; lang: 'en' | 'ar'; className?: string }) {
  const { t } = useTranslation();
  const blocks = plainTextBlocks(text);
  if (blocks.length === 0) return <p className={cn('text-sm text-muted-foreground', className)}>{t('recruitment.jobs.form.preview.empty')}</p>;
  return (
    <div lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} className={cn('flex flex-col gap-3 text-sm leading-relaxed', className)}>
      {blocks.map((block, i) =>
        block.kind === 'paragraph' ? (
          <p key={i} className="break-words">
            {block.lines.map((line, j) => (
              <span key={j}>
                {j > 0 ? <br /> : null}
                {line}
              </span>
            ))}
          </p>
        ) : (
          <ul key={i} className="flex list-disc flex-col gap-1 ps-5">
            {block.items.map((item, j) => (
              <li key={j} className="break-words">
                {item}
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}

/**
 * A stale action's notice (409 `JOB_STATUS_CHANGED`): who changed the job, to what and when, with
 * Reload to see it as it is now. Nothing was written.
 */
export function StaleNotice({ message, onReload, onDismiss, reloading }: { message: string; onReload: () => void; onDismiss?: () => void; reloading?: boolean }) {
  const { t } = useTranslation();
  return (
    <section
      role="alert"
      data-testid="job-stale"
      className="flex flex-col gap-3 rounded-2xl border border-warning bg-warning-soft px-4 py-3 text-warning-ink sm:flex-row sm:items-center"
    >
      <WarningIcon className="size-5 shrink-0" />
      <p className="min-w-0 flex-1 text-sm font-semibold break-words">{message}</p>
      <div className="flex shrink-0 gap-2">
        {onDismiss ? (
          <Button variant="ghost" size="sm" className="cursor-pointer" onClick={onDismiss}>
            {t('recruitment.jobs.stale.dismiss')}
          </Button>
        ) : null}
        <Button variant="secondary" size="sm" className="cursor-pointer" loading={reloading} onClick={onReload}>
          <RetryIcon />
          {t('recruitment.jobs.stale.reload')}
        </Button>
      </div>
    </section>
  );
}

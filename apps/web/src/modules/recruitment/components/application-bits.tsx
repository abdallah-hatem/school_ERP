'use client';

import { schoolDayOf, type ApplicationListItem, type ApplicationStage, type IsoDateTime } from '@school-erp/shared';
import { DownloadIcon, OpenIcon, PdfIcon, SignedCopyIcon } from '@/shared/components/ui/icons';
import { SkeletonText } from '@/shared/components/ui/skeleton';
import { StatusPill } from '@/shared/components/ui/status-pill';
import { formatCount, formatDate } from '@/shared/lib/format';
import { cn } from '@/shared/lib/utils';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { cvKind, fileSizeText, STAGE_LOOK } from '../lib/application-text';

/** An application's stage as its pill: New, Shortlisted … Rejected, Withdrawn. */
export function StagePill({ stage }: { stage: ApplicationStage }) {
  const { t } = useTranslation();
  const look = STAGE_LOOK[stage];
  return (
    <StatusPill tone={look.tone} hollow={look.hollow}>
      {t(`recruitment.stage.${stage}`)}
    </StatusPill>
  );
}

/** The day `iso` falls on at the school, as the screens write dates. */
export function dayOf(at: IsoDateTime, locale: 'en' | 'ar'): string {
  return formatDate(schoolDayOf(new Date(at)), locale);
}

/**
 * The CV as a link through the files route (each opening recorded; the server names it `APP-0012.pdf`
 * / `.docx`, never the stored name): a PDF
 * opens in a new tab, a Word file downloads (never shown in the tab). `compact`: the row's short
 * label ("PDF · 240 KB"); else the page's "Open CV" / "Download CV".
 */
export function CvLink({ app, compact = false }: { app: Pick<ApplicationListItem, 'reference' | 'cv'>; compact?: boolean }) {
  const { t } = useTranslation();
  if (!app.cv) return <span className="text-muted-foreground">{t('recruitment.application.cv.none')}</span>;
  const kind = cvKind(app.cv);
  const size = fileSizeText(app.cv.sizeBytes, t);
  const Icon = kind === 'pdf' ? OpenIcon : DownloadIcon;
  const FileIcon = kind === 'pdf' ? PdfIcon : SignedCopyIcon;
  const label = compact
    ? [t(`recruitment.application.cv.${kind}`), size].filter(Boolean).join(' · ')
    : t(kind === 'pdf' ? 'recruitment.application.cv.open' : 'recruitment.application.cv.download');
  return (
    <a
      href={app.cv.url}
      {...(kind === 'pdf' ? { target: '_blank', rel: 'noreferrer' } : { download: '' })}
      aria-label={t(kind === 'pdf' ? 'recruitment.application.cv.openLabel' : 'recruitment.application.cv.downloadLabel', { reference: app.reference })}
      className={cn(
        'tap-target inline-flex cursor-pointer items-center gap-1.5 rounded-sm font-semibold text-primary hover:underline focus-visible:outline-3 focus-visible:outline-ring/55',
        compact && 'text-sm whitespace-nowrap',
      )}
    >
      {compact ? <FileIcon className="size-4 shrink-0" /> : <Icon className="size-4 shrink-0" />}
      <span>{label}</span>
      {!compact && size ? <span className="font-normal text-muted-foreground">{size}</span> : null}
    </a>
  );
}

/** The rating cell: "4.5 from 2 ratings", or "Not rated". */
export function RatingText({ rating }: { rating: ApplicationListItem['rating'] }) {
  const { t } = useTranslation();
  if (rating.average === null || rating.count === 0) return <span className="text-muted-foreground">{t('recruitment.applications.rating', { count: 0 })}</span>;
  return (
    <span className="tabular whitespace-nowrap">
      {t('recruitment.applications.rating', { count: formatCount(rating.count), average: rating.average.toFixed(1) })}
    </span>
  );
}

/** A two-line cell's skeleton (the applicant, the applied date). */
export function TwoLineSkeleton({ first = 'w-36', second = 'w-24' }: { first?: string; second?: string }) {
  return (
    <span className="flex flex-col gap-0.5">
      <SkeletonText className="font-bold" width={first} />
      <SkeletonText className="text-xs" width={second} />
    </span>
  );
}

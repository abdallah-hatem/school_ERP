import Link from 'next/link';
import type { WebsiteJobSummary } from '@school-erp/shared';
import type { Locale } from '@/shared/i18n';
import { careersTranslator } from '../i18n';
import { formatDay, formatInstantDay } from '../lib/dates';
import { deadlineState, isNewJob, jobPath, jobStageNames } from '../lib/jobs';
import { ArrowIcon } from './icons';

/** Department · its stages, main first (or "Whole school") · employment type, as the contract gives them. */
export function jobFacts(job: WebsiteJobSummary, locale: Locale): string[] {
  const t = careersTranslator(locale);
  const stages = jobStageNames(job, locale);
  return [
    job.department[locale],
    // One fact for every stage ("Primary · Preparatory"), so the dots still part department, stages and type.
    stages.length > 0 ? stages.join(' · ') : t('careers.wholeSchool'),
    t(`careers.employmentType.${job.employmentType}`),
  ];
}

/**
 * One open job on the list (design A1's row): the title with "New" for a week, its facts in a
 * dotted row, then the "Apply by" column — the date, burgundy when 7 days or fewer are left, and
 * the days left — and the round arrow. A job with no deadline shows when it was posted instead.
 * The whole row is the link. On a phone the date drops under the facts and the arrow sits beside
 * the title.
 */
export function JobRow({ job, locale, today }: { job: WebsiteJobSummary; locale: Locale; today: string }) {
  const t = careersTranslator(locale);
  const deadline = deadlineState(job, today);
  const soon = deadline.kind === 'left' && deadline.soon;
  return (
    <li className="border-line border-b last:border-b-0">
      <Link
        href={jobPath(locale, job)}
        prefetch={false}
        data-testid="job-row"
        className="group hover:bg-surface-2 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-6 px-6 py-5 text-inherit no-underline max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-2.5 max-md:p-4"
      >
        <div className="min-w-0">
          <h3 className="font-display m-0 mb-1.5 flex flex-wrap items-center gap-2.5 text-[21px] leading-[1.25] font-semibold [overflow-wrap:anywhere] max-md:text-[19px] rtl:text-[22px] rtl:font-bold">
            <span>{job.title[locale]}</span>
            {isNewJob(job, today) ? (
              <span className="border-accent text-accent rounded-[3px] border px-[7px] py-px font-sans text-xs font-semibold">
                {t('careers.newBadge')}
              </span>
            ) : null}
          </h3>
          <div className="site-meta text-muted-foreground text-sm font-medium">
            {jobFacts(job, locale).map((fact, i) => (
              <span key={i}>{fact}</span>
            ))}
          </div>
        </div>
        <div className="text-muted-foreground text-end text-sm whitespace-nowrap max-md:col-span-full max-md:row-start-3 max-md:flex max-md:flex-wrap max-md:gap-1.5 max-md:text-start max-md:text-[13.5px]">
          {deadline.kind === 'left' ? (
            <>
              <span>{t('careers.applyBy')}</span>{' '}
              <b
                className={`font-display block text-lg font-semibold max-md:inline max-md:font-sans max-md:text-[13.5px] max-md:font-bold rtl:font-bold ${soon ? 'text-accent' : 'text-foreground'}`}
              >
                {formatDay(job.deadline!, locale, 'dayMonth')}
              </b>
              <span>{deadline.days === 0 ? t('careers.lastDay') : t('careers.daysLeft', { count: deadline.days })}</span>
            </>
          ) : (
            <>
              <span>{t('careers.posted')}</span>{' '}
              <b className="font-display text-foreground block text-lg font-semibold max-md:inline max-md:font-sans max-md:text-[13.5px] max-md:font-bold rtl:font-bold">
                {formatInstantDay(job.publishedAt, locale)}
              </b>
            </>
          )}
        </div>
        <span
          aria-hidden="true"
          className="border-line text-primary group-hover:border-primary group-hover:bg-primary group-hover:text-on-primary grid size-10 place-items-center rounded-full border max-md:col-start-2 max-md:row-span-2 max-md:row-start-1 max-md:size-[34px] max-md:self-center"
        >
          <ArrowIcon />
        </span>
      </Link>
    </li>
  );
}

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { WebsiteJobDetail } from '@school-erp/shared';
import { dirFor, type Locale } from '@/shared/i18n';
import { PRIMARY_BUTTON } from '@/shared/components/status-page';
import { BackIcon } from '../components/icons';
import { jobFacts } from '../components/job-row';
import { PlainText } from '../components/plain-text';
import { careersTranslator } from '../i18n';
import { formatDay, formatInstant, formatInstantDay, formatMonthShort } from '../lib/dates';
import { applyPath, deadlineState, isClosed, jobStageNames, listPath, textIn } from '../lib/jobs';

/**
 * A job's page (design A1 "Job detail"): the navy band with "All jobs", the title and its facts;
 * then the article (About the role, What you need — HR's plain text, paragraphs and bullets) beside
 * a sticky card with the deadline's calendar leaf, the key facts and **Apply**. On a phone the card
 * comes first and Apply moves to a bar along the bottom.
 *
 * **Closed** (spec: answered for 30 days after closing): the same page, a "Closed" mark in the band,
 * and in place of the deadline and Apply a notice saying when it stopped accepting applications
 * (12-hour time, school clock) with a link to the open jobs. `noindex` (the route's metadata).
 *
 * A text missing in this language is shown in the other, with that language's `lang` and `dir` and
 * a note saying so. Departures from the mockup, for real data: no "Good to have" / "What we offer"
 * / start date / salary / location (the ERP has description and requirements only), no share card
 * (it needs a script and outside addresses; CSP is `'self'` only), and "Openings" and "Posted"
 * among the facts.
 */
export function JobPage({ job, locale, today, jsonLd }: { job: WebsiteJobDetail; locale: Locale; today: string; jsonLd?: ReactNode }) {
  const t = careersTranslator(locale);
  const closed = isClosed(job);
  const description = textIn(job.description, locale);
  const requirements = textIn(job.requirements, locale);
  const deadline = deadlineState(job, today);
  const daysText =
    deadline.kind === 'left' ? (deadline.days === 0 ? t('careers.lastDay') : t('careers.daysLeft', { count: deadline.days })) : null;

  const section = (heading: string, text: NonNullable<ReturnType<typeof textIn>>, testId: string) => (
    <section aria-labelledby={`${testId}-heading`} data-testid={testId} className="[&+&]:mt-7">
      <h2 id={`${testId}-heading`} className="font-display m-0 mb-2.5 text-[22px] font-semibold rtl:font-bold">
        {heading}
      </h2>
      {text.fallback ? <p className="text-muted-foreground m-0 mb-2 text-[13.5px]">{t('careers.job.otherLanguageNote')}</p> : null}
      <PlainText text={text.text} lang={text.fallback ? text.lang : undefined} dir={text.fallback ? dirFor(text.lang) : undefined} />
    </section>
  );

  const stages = jobStageNames(job, locale);
  const facts: Array<[string, string]> = [
    [t('careers.job.department'), job.department[locale]],
    // Its main stage then its other stages (owner, 2026-12-05): "Primary · Preparatory".
    [stages.length > 1 ? t('careers.job.stages') : t('careers.job.stage'), stages.length > 0 ? stages.join(' · ') : t('careers.wholeSchool')],
    [t('careers.job.type'), t(`careers.employmentType.${job.employmentType}`)],
    [t('careers.job.openings'), String(job.openings)],
    [t('careers.job.posted'), formatInstantDay(job.publishedAt, locale)],
  ];

  return (
    <>
      {jsonLd}
      <section className="site-band" aria-labelledby="job-title">
        <div className="site-wrap relative pt-7 pb-12 max-md:pt-[18px] max-md:pb-10">
          <Link
            href={listPath(locale)}
            className="text-gold relative inline-flex min-h-10 items-center gap-2 text-[14.5px] font-semibold no-underline hover:underline"
          >
            <BackIcon />
            {t('careers.job.back')}
          </Link>
          <h1
            id="job-title"
            className="font-display text-on-primary relative mt-4 mb-3.5 max-w-[24ch] text-[clamp(30px,4vw,44px)] leading-[1.1] font-medium tracking-[-0.01em] [overflow-wrap:anywhere] rtl:leading-[1.35] rtl:font-bold rtl:tracking-normal"
          >
            {job.title[locale]}
          </h1>
          <div className="site-meta text-on-primary-muted relative text-sm font-medium">
            {closed ? (
              <span
                data-testid="job-closed-badge"
                className="border-gold text-gold rounded-[3px] border px-[7px] py-px text-xs font-semibold"
              >
                {t('careers.job.closedBadge')}
              </span>
            ) : null}
            {jobFacts(job, locale).map((fact, i) => (
              <span key={i}>{fact}</span>
            ))}
          </div>
        </div>
      </section>

      <main id="main" tabIndex={-1} className="site-wrap pb-16 outline-none">
        <div className="-mt-6 grid grid-cols-[minmax(0,1fr)_340px] items-start gap-7 max-md:mt-[-24px] max-md:grid-cols-1 max-md:gap-4">
          <article data-testid="job-article" className="bg-card shadow-card relative rounded-md px-9 py-8 max-md:px-5 max-md:py-[22px]">
            {description ? section(t('careers.job.about'), description, 'job-description') : null}
            {requirements ? section(t('careers.job.requirements'), requirements, 'job-requirements') : null}
          </article>

          <aside className="sticky top-4 grid gap-4 max-md:relative max-md:top-auto max-md:order-first">
            <div data-testid="job-side" className="bg-card shadow-card rounded-md p-[22px]">
              {closed ? (
                <div
                  data-testid="job-closed"
                  role="status"
                  className="border-line border-s-accent bg-surface-2 mb-4 rounded-sm border border-s-[3px] p-3.5"
                >
                  <h2 className="m-0 mb-1 text-base font-semibold">{t('careers.job.closedTitle')}</h2>
                  <p className="text-muted-foreground m-0 text-[14.5px]">
                    {t('careers.job.closedBody', {
                      date: formatInstant(job.closedAt!, locale),
                    })}
                  </p>
                </div>
              ) : (
                <div className="border-line bg-surface-2 mb-4 flex items-center gap-3.5 rounded-sm border p-3.5" data-testid="job-deadline">
                  {job.deadline ? (
                    <div
                      aria-hidden="true"
                      className="bg-primary font-display text-on-primary grid h-[58px] w-[54px] shrink-0 place-content-center rounded-[2px] text-center text-[22px] leading-[1.05] font-semibold"
                    >
                      {Number(job.deadline.slice(8, 10))}
                      <small className="text-gold block font-sans text-[11px] font-bold">{formatMonthShort(job.deadline, locale)}</small>
                    </div>
                  ) : null}
                  <div className="text-foreground min-w-0">
                    <span className="block text-[13.5px]">
                      {job.deadline
                        ? t('careers.job.applyByDate', {
                            date: formatDay(job.deadline, locale, 'weekday'),
                          })
                        : t('careers.job.noDeadline')}
                    </span>
                    <strong className={`block text-base ${deadline.kind === 'left' && deadline.soon ? 'text-accent' : ''}`}>
                      {daysText ?? t('careers.job.noDeadlineHint')}
                    </strong>
                  </div>
                </div>
              )}

              <dl className="m-0 grid gap-3" data-testid="job-facts">
                {facts.map(([label, value]) => (
                  <div
                    key={label}
                    className="border-line flex justify-between gap-3 border-b border-dashed pb-2.5 text-[14.5px] last:border-b-0 last:pb-0"
                  >
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="m-0 text-end font-semibold">{value}</dd>
                  </div>
                ))}
              </dl>

              <div className="mt-[18px] max-md:hidden">
                {closed ? (
                  <Link href={listPath(locale)} className={`${PRIMARY_BUTTON} w-full`}>
                    {t('careers.job.closedAction')}
                  </Link>
                ) : (
                  <>
                    <Link href={applyPath(locale, job)} prefetch={false} data-testid="job-apply" className={`${PRIMARY_BUTTON} w-full`}>
                      {t('careers.job.apply')}
                    </Link>
                    <p className="text-muted-foreground m-0 mt-2.5 text-center text-[13.5px]">{t('careers.job.applyHint')}</p>
                  </>
                )}
              </div>
            </div>
          </aside>
        </div>
      </main>

      {/* The phone's bottom bar (design A1): the deadline and Apply, always in reach. */}
      <div className="border-line bg-card sticky bottom-0 z-10 hidden items-center gap-2.5 border-t px-[18px] py-3 shadow-[0_-8px_20px_-12px_color-mix(in_srgb,var(--primary-deep)_25%,transparent)] max-md:flex">
        {closed ? (
          <Link href={listPath(locale)} className={`${PRIMARY_BUTTON} min-h-11 w-full`}>
            {t('careers.job.closedAction')}
          </Link>
        ) : (
          <>
            <div className="text-muted-foreground min-w-0 text-[13px] leading-[1.3]">
              <b className="text-foreground block text-[14.5px]">
                {job.deadline
                  ? `${t('careers.job.deadline')}: ${formatDay(job.deadline, locale, 'dayMonth')}`
                  : t('careers.job.noDeadline')}
              </b>
              {daysText ?? t('careers.job.noDeadlineHint')}
            </div>
            <Link
              href={applyPath(locale, job)}
              prefetch={false}
              data-testid="job-apply-bar"
              className={`${PRIMARY_BUTTON} ms-auto min-h-11 px-[18px] py-3`}
            >
              {t('careers.job.applyShort')}
            </Link>
          </>
        )}
      </div>
    </>
  );
}

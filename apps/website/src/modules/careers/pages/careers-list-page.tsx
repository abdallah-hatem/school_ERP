import type { WebsiteJobsPage } from '@school-erp/shared';
import type { SchoolProfile } from '@/lib/erp/school-profile';
import type { Locale } from '@/shared/i18n';
import { BandArt } from '../components/band-art';
import { JobRow } from '../components/job-row';
import { Pager } from '../components/pager';
import { PlainText } from '../components/plain-text';
import { careersTranslator } from '../i18n';
import { pageCount } from '../lib/jobs';

/**
 * `/<lang>/careers` (design A1 "Careers home"): the navy band with the eyebrow, "Join our team", the
 * school's own intro (Settings → Recruitment, in this language; none set → no paragraph) and the
 * crest or the school's logo; then the open jobs as rows under their count, paged by the ERP. With
 * no open job, the empty card alone says so (no "0 open positions" above it).
 *
 * Departures from the mockup, for real data: no search-and-filter card (the ERP's list takes no
 * search or filter; a school has a handful of jobs), and no "Careers / <city>" crumb (the profile
 * has no city).
 */
export function CareersListPage({
  locale,
  school,
  jobs,
  today,
}: {
  locale: Locale;
  school: Pick<SchoolProfile, 'careersIntro' | 'logoUrl'>;
  jobs: WebsiteJobsPage;
  today: string;
}) {
  const t = careersTranslator(locale);
  const intro = school.careersIntro[locale]?.trim();
  const pages = pageCount(jobs.total, jobs.limit);
  return (
    <>
      <section className="site-band" aria-labelledby="careers-title">
        <div className="site-wrap relative grid items-center gap-6 pt-[60px] pb-[100px] max-md:pt-[30px] max-md:pb-[84px] md:grid-cols-[1.1fr_.9fr]">
          <div className="relative min-w-0">
            <p className="site-eyebrow m-0 text-[15px]">{t('careers.eyebrow')}</p>
            <h1
              id="careers-title"
              className={`font-display text-on-primary mt-[18px] text-[clamp(44px,5.8vw,72px)] leading-[1.02] font-medium tracking-[-0.015em] max-md:text-[44px] rtl:leading-[1.3] rtl:font-bold rtl:tracking-normal ${intro ? 'mb-[18px]' : 'mb-0'}`}
            >
              {t('careers.title')}
            </h1>
            {intro ? (
              <div data-testid="careers-intro" className="text-on-primary-muted text-[17.5px] max-md:text-[15.5px]">
                <PlainText text={intro} className="max-w-[52ch]" />
              </div>
            ) : null}
          </div>
          <BandArt school={school} />
        </div>
      </section>

      <main id="main" tabIndex={-1} className="site-wrap pb-16 outline-none">
        {jobs.total > 0 ? (
          <>
            <div className="mt-9 mb-3.5 flex items-baseline justify-between max-md:mt-[22px] max-md:mb-2.5">
              <h2 data-testid="careers-count" className="font-display m-0 text-[26px] font-medium max-md:text-[22px] rtl:font-bold">
                {t('careers.openPositions', { count: jobs.total })}
              </h2>
            </div>
            <ul data-testid="careers-jobs" className="bg-card shadow-card m-0 list-none overflow-hidden rounded-md p-0">
              {jobs.items.map((job) => (
                <JobRow key={job.publicId} job={job} locale={locale} today={today} />
              ))}
            </ul>
            <Pager locale={locale} page={jobs.page} pages={pages} />
          </>
        ) : (
          <div data-testid="careers-empty" className="bg-card shadow-card mt-9 rounded-md px-6 py-14 text-center max-md:mt-[22px]">
            <h2 className="font-display m-0 mb-2 text-[28px] font-medium max-md:text-[24px] rtl:font-bold">{t('careers.emptyTitle')}</h2>
            <p className="text-muted-foreground mx-auto mb-0 max-w-[44ch]">{t('careers.emptyBody')}</p>
          </div>
        )}
      </main>
    </>
  );
}

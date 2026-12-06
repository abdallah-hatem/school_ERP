import Link from 'next/link';
import type { WebsiteJobDetail } from '@school-erp/shared';
import type { SchoolProfile } from '@/lib/erp/school-profile';
import { PRIMARY_BUTTON } from '@/shared/components/status-page';
import type { Locale } from '@/shared/i18n';
import { ApplicationForm } from '../components/application-form';
import { BackIcon } from '../components/icons';
import { careersTranslator } from '../i18n';
import { formatInstant } from '../lib/dates';
import { FORM_RULES } from '../lib/form-rules';
import { privacyPath } from '@/shared/i18n/config';
import { isClosed, jobPath, listPath, thanksPath } from '../lib/jobs';

/**
 * `/<lang>/careers/<job>/apply` (design A1 "Apply form"; plan T18): the navy band with the way back
 * to the job and "Applying for …", then the form card overlapping its edge. A job that closed
 * meanwhile shows when it stopped accepting applications and a link to the open jobs, no form.
 */
export function ApplyPage({ job, locale, school }: { job: WebsiteJobDetail; locale: Locale; school: SchoolProfile }) {
  const t = careersTranslator(locale);
  const closed = isClosed(job);
  return (
    <>
      <section className="site-band" aria-labelledby="apply-title">
        <div className="site-wrap relative mx-auto max-w-[824px] pt-7 pb-10 max-md:pt-[18px] max-md:pb-9">
          <Link
            href={jobPath(locale, job)}
            data-testid="apply-back"
            className="text-gold relative inline-flex min-h-10 max-w-full items-center gap-2 text-[14.5px] font-semibold no-underline hover:underline"
          >
            <BackIcon />
            <span className="truncate">{job.title[locale]}</span>
          </Link>
          <h1
            id="apply-title"
            className="font-display text-on-primary relative mt-3 mb-0 text-[clamp(28px,3.4vw,38px)] leading-[1.15] font-medium [overflow-wrap:anywhere] rtl:leading-[1.4] rtl:font-bold"
          >
            {t('careers.apply.title', { job: job.title[locale] })}
          </h1>
        </div>
      </section>

      <main id="main" tabIndex={-1} className="site-wrap pb-16 outline-none">
        {closed ? (
          <div
            data-testid="apply-closed"
            role="status"
            className="bg-card shadow-card relative mx-auto -mt-6 max-w-[760px] rounded-md px-9 py-8 max-md:px-5"
          >
            <h2 className="m-0 mb-1 text-lg font-semibold">{t('careers.job.closedTitle')}</h2>
            <p className="text-muted-foreground m-0">{t('careers.job.closedBody', { date: formatInstant(job.closedAt!, locale) })}</p>
            <Link href={listPath(locale)} className={`${PRIMARY_BUTTON} mt-6`}>
              {t('careers.job.closedAction')}
            </Link>
          </div>
        ) : (
          <ApplicationForm
            locale={locale}
            publicId={job.publicId}
            schoolName={school.name[locale]}
            questions={job.questions}
            noticeVersion={school.privacyNotice.version}
            rules={FORM_RULES}
            privacyHref={privacyPath(locale)}
            thanksHref={thanksPath(locale, job)}
            listHref={listPath(locale)}
          />
        )}
      </main>
    </>
  );
}

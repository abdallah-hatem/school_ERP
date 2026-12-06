import Link from 'next/link';
import type { SchoolProfile } from '@/lib/erp/school-profile';
import { dirFor, type Locale } from '@/shared/i18n';
import { BackIcon } from '../components/icons';
import { PlainText } from '../components/plain-text';
import { careersTranslator } from '../i18n';
import { listPath, textIn } from '../lib/jobs';

/**
 * `/<lang>/privacy` — the privacy notice applicants agree to (spec → Privacy): the current version
 * from the ERP's school profile, `{retentionMonths}` already filled in by the ERP. Plain text like a
 * job's (paragraphs and "- " bullets, React text only). The notice in the page's language; when the
 * school left that one empty, the other, marked and in its own direction. The version is shown, so
 * an applicant can name the text they agreed to.
 *
 * Design A1's job page, without the side card: the navy band with "All jobs" and the heading, then
 * the text on a white card.
 */
export function PrivacyPage({ locale, school }: { locale: Locale; school: SchoolProfile }) {
  const t = careersTranslator(locale);
  const notice = school.privacyNotice;
  const text = textIn(notice, locale);
  return (
    <>
      <section className="site-band" aria-labelledby="privacy-title">
        <div className="site-wrap relative pt-7 pb-12 max-md:pt-[18px] max-md:pb-10">
          <Link
            href={listPath(locale)}
            className="text-gold relative inline-flex min-h-10 items-center gap-2 text-[14.5px] font-semibold no-underline hover:underline"
          >
            <BackIcon />
            {t('careers.job.back')}
          </Link>
          <h1
            id="privacy-title"
            className="font-display text-on-primary relative mt-4 mb-3.5 text-[clamp(30px,4vw,44px)] leading-[1.1] font-medium tracking-[-0.01em] rtl:leading-[1.35] rtl:font-bold rtl:tracking-normal"
          >
            {t('careers.privacy.title')}
          </h1>
          <p className="text-on-primary-muted relative m-0 max-w-[60ch] text-[15px]">{t('careers.privacy.intro', { school: school.name[locale] })}</p>
        </div>
      </section>

      <main id="main" tabIndex={-1} className="site-wrap pb-16 outline-none">
        <article
          data-testid="privacy-notice"
          className="bg-card shadow-card relative -mt-6 rounded-md px-9 py-8 max-md:px-5 max-md:py-[22px]"
        >
          {text ? (
            <>
              {text.fallback ? <p className="text-muted-foreground m-0 mb-2 text-[13.5px]">{t('careers.job.otherLanguageNote')}</p> : null}
              <PlainText text={text.text} lang={text.fallback ? text.lang : undefined} dir={text.fallback ? dirFor(text.lang) : undefined} />
            </>
          ) : null}
          <p data-testid="privacy-version" className="text-muted-foreground border-line m-0 mt-7 border-t pt-4 text-[13.5px]">
            {t('careers.privacy.version', { version: notice.version })}
          </p>
        </article>
      </main>
    </>
  );
}

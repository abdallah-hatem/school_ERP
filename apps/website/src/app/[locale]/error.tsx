'use client';

import { useParams, useRouter } from 'next/navigation';
import { startTransition } from 'react';
import { CareersUnavailablePage, careersTranslator } from '@/modules/careers/status-pages';
import { StatusPage } from '@/shared/components/status-page';
import { FALLBACK_LOCALE, isLocale, shellTranslator } from '@/shared/i18n';
import { useErrorReference } from '@/shared/lib/error-reference';
import { isErpUnavailableDigest } from '@/shared/lib/unavailable';

const RETRY_BUTTON =
  'inline-flex min-h-12 items-center justify-center rounded-sm bg-accent px-[22px] py-3 font-semibold text-accent-foreground hover:bg-accent-hover';

/**
 * A page failed while rendering, inside the header and footer, with a retry.
 *
 * - **The ERP unavailable** (`ErpError`'s digest, `shared/lib/unavailable.ts`): "Careers are
 *   unavailable right now" — the ERP went away after the proxy's check (a job list past its 10
 *   minutes while the school's profile, good for an hour, still serves). Next gives a page that
 *   throws a 500, not a 503: the proxy's own 503 covers the outage with no profile at all.
 * - **Anything else**: "Something went wrong" and the reference code (Next's digest for a server
 *   error) a person can quote, logged as `[error-ref <code>]`, which browser error tracking picks up.
 */
export default function LocaleError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const params = useParams<{ locale?: string }>();
  const locale = params?.locale && isLocale(params.locale) ? params.locale : FALLBACK_LOCALE;
  const t = shellTranslator(locale);
  const code = useErrorReference(error);
  const router = useRouter();
  // A server error: ask the server again (`refresh`), then re-render the segment (`reset`).
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
  if (isErpUnavailableDigest(error.digest)) {
    return (
      <CareersUnavailablePage
        locale={locale}
        action={
          <button type="button" onClick={retry} className={RETRY_BUTTON}>
            {careersTranslator(locale)('careers.unavailable.retry')}
          </button>
        }
      />
    );
  }
  return (
    <StatusPage
      testId="page-error"
      title={t('error.title')}
      body={t('error.body')}
      action={
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" onClick={retry} className={RETRY_BUTTON}>
            {t('error.retry')}
          </button>
          <small className="text-muted-foreground">
            {`${t('error.code')}: `}
            <bdi className="font-mono font-bold tracking-wide">{code}</bdi>
          </small>
        </div>
      }
    />
  );
}

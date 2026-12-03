'use client';

import { useParams } from 'next/navigation';
import { StatusPage } from '@/shared/components/status-page';
import { FALLBACK_LOCALE, isLocale, shellTranslator } from '@/shared/i18n';
import { useErrorReference } from '@/shared/lib/error-reference';

/**
 * A page failed while rendering: a calm message inside the header and footer, a retry, and the
 * reference code (Next's digest for a server error) a person can quote. The code is logged as
 * `[error-ref <code>]`, which browser error tracking picks up.
 */
export default function LocaleError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const params = useParams<{ locale?: string }>();
  const locale = params?.locale && isLocale(params.locale) ? params.locale : FALLBACK_LOCALE;
  const t = shellTranslator(locale);
  const code = useErrorReference(error);
  return (
    <StatusPage
      testId="page-error"
      title={t('error.title')}
      body={t('error.body')}
      action={
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={reset}
            className="inline-flex min-h-12 items-center justify-center rounded-sm bg-accent px-[22px] py-3 font-semibold text-accent-foreground hover:bg-accent-hover"
          >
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

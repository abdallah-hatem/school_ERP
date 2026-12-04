import type { ReactNode } from 'react';
import { PRIMARY_BUTTON, StatusPage } from '@/shared/components/status-page';
import type { Locale } from '@/shared/i18n';
import { careersTranslator } from '../i18n';

/**
 * "Careers are unavailable right now" (spec: the ERP unreachable, too slow, a bad answer, or its
 * last answer too old) inside the site's header and footer. No script and no server-only code, so
 * the browser's error boundary (`app/[locale]/error.tsx`) renders it too.
 *
 * `action`: the error boundary's own retry button; else `retryHref`, a link that loads the page
 * again; else none. A response that must carry the 503 status itself (the proxy, a route handler)
 * uses `careersUnavailableAnswer` (`status-document.ts`) instead.
 */
export function CareersUnavailablePage({ locale, action, retryHref }: { locale: Locale; action?: ReactNode; retryHref?: string }) {
  const t = careersTranslator(locale);
  return (
    <StatusPage
      testId="careers-unavailable"
      eyebrow={t('careers.unavailable.eyebrow')}
      title={t('careers.unavailable.title')}
      body={t('careers.unavailable.body')}
      action={
        action ??
        (retryHref ? (
          <a href={retryHref} className={PRIMARY_BUTTON}>
            {t('careers.unavailable.retry')}
          </a>
        ) : undefined)
      }
    />
  );
}

import Link from 'next/link';
import type { ReactNode } from 'react';
import { PRIMARY_BUTTON, StatusPage } from '@/shared/components/status-page';
import type { Locale } from '@/shared/i18n';
import { careersTranslator } from '../i18n';
import { careersHome, minutesToWait } from '../lib/status';

/**
 * "Too many attempts. Try again in N minutes." (spec → Abuse: a rate limit's 429) inside the site's
 * header and footer. N is the wait in whole minutes, rounded up (G-12), never 0. No script and no
 * server-only code. `action` replaces the default link back to the open jobs.
 *
 * A response that must carry the 429 status and `Retry-After` itself (a route handler) uses
 * `tooManyTriesAnswer` (`status-document.ts`) instead.
 */
export function TooManyTriesPage({ locale, retryAfterSeconds, action }: { locale: Locale; retryAfterSeconds: number; action?: ReactNode }) {
  const t = careersTranslator(locale);
  return (
    <StatusPage
      testId="too-many-tries"
      eyebrow={t('careers.tooManyTries.eyebrow')}
      title={t('careers.tooManyTries.title')}
      body={t('careers.tooManyTries.body', { count: minutesToWait(retryAfterSeconds) })}
      action={
        action ?? (
          <Link href={careersHome(locale)} className={PRIMARY_BUTTON}>
            {t('careers.tooManyTries.action')}
          </Link>
        )
      }
    />
  );
}

import Link from 'next/link';
import { PRIMARY_BUTTON, StatusPage } from '@/shared/components/status-page';
import type { Locale } from '@/shared/i18n';
import { careersTranslator } from '../i18n';
import { listPath } from '../lib/jobs';

/**
 * A job address the ERP doesn't answer (a draft, archived, closed over 30 days, unknown, or not a
 * job's address at all): a 404 in the site's calm status layout, `noindex`, with the open jobs one
 * click away. A job closed within 30 days is not "gone": its own page shows it closed.
 */
export function JobNotFoundPage({ locale }: { locale: Locale }) {
  const t = careersTranslator(locale);
  return (
    <StatusPage
      testId="job-not-found"
      eyebrow="404"
      title={t('careers.job.notFoundTitle')}
      body={t('careers.job.notFoundBody')}
      action={
        <Link href={listPath(locale)} className={PRIMARY_BUTTON}>
          {t('careers.job.notFoundAction')}
        </Link>
      }
    />
  );
}

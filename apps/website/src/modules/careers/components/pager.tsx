import Link from 'next/link';
import type { Locale } from '@/shared/i18n';
import { careersTranslator } from '../i18n';
import { listPath } from '../lib/jobs';
import { ArrowIcon, BackIcon } from './icons';

const LINK =
  'inline-flex min-h-11 items-center gap-2 rounded-sm border border-line bg-card px-4 py-2 text-[15px] font-semibold text-primary no-underline hover:bg-surface-2';

/**
 * Previous / "Page 2 of 3" / Next under the list, when the jobs fill more than one page. Plain
 * links to `?page=N` (the ERP pages; nothing is paged in the browser), so every page has its own
 * address a crawler can follow.
 */
export function Pager({ locale, page, pages }: { locale: Locale; page: number; pages: number }) {
  if (pages <= 1) return null;
  const t = careersTranslator(locale);
  return (
    <nav
      aria-label={t('careers.pages.label')}
      data-testid="careers-pager"
      className="mt-5 flex flex-wrap items-center justify-between gap-3"
    >
      {page > 1 ? (
        <Link href={listPath(locale, page - 1)} rel="prev" className={LINK}>
          <BackIcon />
          {t('careers.pages.previous')}
        </Link>
      ) : (
        <span />
      )}
      <span className="text-muted-foreground text-sm" aria-current="page">
        {t('careers.pages.current', { page, pages })}
      </span>
      {page < pages ? (
        <Link href={listPath(locale, page + 1)} rel="next" className={LINK}>
          {t('careers.pages.next')}
          <ArrowIcon />
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

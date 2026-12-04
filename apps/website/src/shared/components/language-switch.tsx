'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { otherLocale, swapLocaleInPath, type Locale } from '@/shared/i18n/config';

type Props = { locale: Locale; label: string; title: string };

/**
 * The same page in the other language (the address carries the language; no cookie): the path and
 * its query kept (`/en/careers?page=2` → `/ar/careers?page=2`), on every page — a job, the privacy
 * notice, a 404. Its words are in the language it switches to, so a reader who can't read this page
 * still finds it.
 */
export function LanguageSwitch(props: Props) {
  // `useSearchParams` reads the query in the browser; until it can, the link keeps the path alone.
  return (
    <Suspense fallback={<SwitchLink {...props} search="" />}>
      <SwitchWithQuery {...props} />
    </Suspense>
  );
}

function SwitchWithQuery(props: Props) {
  const query = useSearchParams()?.toString() ?? '';
  return <SwitchLink {...props} search={query ? `?${query}` : ''} />;
}

function SwitchLink({ locale, label, title, search }: Props & { search: string }) {
  const pathname = usePathname() ?? `/${locale}`;
  const target = otherLocale(locale);
  return (
    <Link
      href={`${swapLocaleInPath(pathname, target)}${search}`}
      hrefLang={target}
      lang={target}
      aria-label={title}
      prefetch={false}
      data-testid="language-switch"
      className="ms-auto inline-flex min-h-10 items-center gap-1.5 rounded-sm border border-line bg-card px-3.5 py-1.5 text-sm font-semibold text-foreground no-underline hover:bg-surface-2"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" />
      </svg>
      {label}
    </Link>
  );
}

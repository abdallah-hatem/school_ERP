import { SYSTEM_ADMIN_ROLE } from '@school-erp/shared';
import { notFound } from 'next/navigation';
import { getSession } from '@/core/auth';
import { DebugErrorsPanel } from '@/core/diagnostics/components/debug-errors-panel';
import { debugRoutesEnabled } from '@/lib/error-tracking';
import arText from '@school-erp/shared/locales/ar/debug-errors.json';
import enText from '@school-erp/shared/locales/en/debug-errors.json';
import { isLocale } from '@/shared/lib/i18n';

/**
 * `/__debug/errors` (the folder is `%5F%5Fdebug`: a folder starting with `_` is private in Next):
 * buttons that break things on purpose to check error tracking (docs/ERROR_TRACKING.md). Only with
 * ERROR_TEST_ROUTES=1 on local or dev, and only for the System admin — anyone else gets the 404.
 * `?throw=server-component` throws while rendering here on the server.
 */
export default async function DebugErrorsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ throw?: string }>;
}) {
  if (!debugRoutesEnabled(process.env)) notFound();
  const [{ locale }, query, user] = await Promise.all([params, searchParams, getSession()]);
  if (!isLocale(locale) || !user?.roles.some((r) => r.key === SYSTEM_ADMIN_ROLE)) notFound();
  if (query.throw === 'server-component') throw new Error('Debug: thrown in a server component');
  const text = locale === 'ar' ? arText : enText;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-4 bg-background px-4 py-8 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-extrabold">{text.title}</h1>
        <p className="text-sm text-muted-foreground">{text.intro}</p>
      </header>
      <DebugErrorsPanel user={{ id: user.id, roles: user.roles.map((r) => r.key) }} text={text} locale={locale} />
    </main>
  );
}

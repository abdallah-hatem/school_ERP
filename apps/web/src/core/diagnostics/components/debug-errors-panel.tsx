'use client';

import { DEBUG_ERROR_KINDS, type DebugErrorKind } from '@school-erp/shared';
import Link from 'next/link';
import { useState, useTransition, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { useTranslation } from '@/shared/providers/i18n-provider';
import { clientErrorTrackingOn } from '@/lib/error-tracking-client';
import { TRIGGER_API_ERROR } from '../apis';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
      <h2 className="text-base font-bold">{title}</h2>
      <div className="flex flex-wrap gap-2">{children}</div>
    </section>
  );
}

/**
 * The buttons of `/__debug/errors` (docs/ERROR_TRACKING.md): each breaks something on purpose — in
 * the browser, in the API (each debug kind) or in a server component — so its arrival in GlitchTip
 * can be checked.
 */
export function DebugErrorsPanel() {
  const { t, locale } = useTranslation();
  const [crash, setCrash] = useState(false);
  const [results, setResults] = useState<Partial<Record<DebugErrorKind, number>>>({});
  const [note, setNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [running, setRunning] = useState<DebugErrorKind | null>(null);

  // Thrown while rendering, so the page's error boundary catches it (and reports it).
  if (crash) throw new Error('Debug: thrown in the browser while rendering');

  const callApi = (kind: DebugErrorKind) => {
    setRunning(kind);
    startTransition(async () => {
      const { status } = await TRIGGER_API_ERROR(kind);
      setResults((r) => ({ ...r, [kind]: status }));
      setRunning(null);
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {!clientErrorTrackingOn() ? (
        <p role="status" className="rounded-xl bg-warning-soft px-4 py-3 text-sm text-warning-ink">
          {t('ui.debugErrors.trackingOff')}
        </p>
      ) : null}

      <Section title={t('ui.debugErrors.browserSection')}>
        <Button variant="destructive-outline" onClick={() => setCrash(true)}>
          {t('ui.debugErrors.throwInBrowser')}
        </Button>
        <Button
          variant="destructive-outline"
          onClick={() => {
            void Promise.reject(new Error('Debug: an unhandled promise rejection in the browser'));
            setNote(t('ui.debugErrors.rejected'));
          }}
        >
          {t('ui.debugErrors.rejectPromise')}
        </Button>
        {note ? (
          <p role="status" className="basis-full text-sm text-muted-foreground">
            {note}
          </p>
        ) : null}
      </Section>

      <Section title={t('ui.debugErrors.apiSection')}>
        <ul className="flex w-full flex-col gap-2">
          {DEBUG_ERROR_KINDS.map((kind) => (
            <li key={kind} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button
                variant={kind === 'coded-4xx' ? 'secondary' : 'destructive-outline'}
                loading={pending && running === kind}
                onClick={() => callApi(kind)}
              >
                {t(`ui.debugErrors.kinds.${kind}`)}
              </Button>
              {results[kind] !== undefined ? (
                <span role="status" className="text-sm text-muted-foreground">
                  {t('ui.debugErrors.result', { status: results[kind] })}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </Section>

      <Section title={t('ui.debugErrors.serverSection')}>
        <Button variant="destructive-outline" asChild>
          <Link href={`/${locale}/__debug/errors?throw=server-component`} prefetch={false}>
            {t('ui.debugErrors.throwInServerComponent')}
          </Link>
        </Button>
      </Section>
    </div>
  );
}

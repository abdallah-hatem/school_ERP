'use client';

import { DEBUG_ERROR_KINDS, type DebugErrorKind } from '@school-erp/shared/error-tracking';
import Link from 'next/link';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import type enText from '@school-erp/shared/locales/en/debug-errors.json';
import { clientErrorTrackingOn, setErrorTrackingUser } from '@/lib/error-tracking-client';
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
/** The page's words (`locales/<lang>/debug-errors.json`, loaded by the page only — no other screen carries them). */
export type DebugErrorsText = typeof enText;

export function DebugErrorsPanel({
  user,
  text,
  locale,
}: {
  user: { id: string; roles: string[] };
  text: DebugErrorsText;
  locale: string;
}) {
  // This page's events carry who triggered them ({ id, roles } only).
  const roles = user.roles.join(',');
  useEffect(() => setErrorTrackingUser({ id: user.id, roles: roles ? roles.split(',') : [] }), [user.id, roles]);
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
          {text.trackingOff}
        </p>
      ) : null}

      <Section title={text.browserSection}>
        <Button variant="destructive-outline" onClick={() => setCrash(true)}>
          {text.throwInBrowser}
        </Button>
        <Button
          variant="destructive-outline"
          onClick={() => {
            void Promise.reject(new Error('Debug: an unhandled promise rejection in the browser'));
            setNote(text.rejected);
          }}
        >
          {text.rejectPromise}
        </Button>
        {note ? (
          <p role="status" className="basis-full text-sm text-muted-foreground">
            {note}
          </p>
        ) : null}
      </Section>

      <Section title={text.apiSection}>
        <ul className="flex w-full flex-col gap-2">
          {DEBUG_ERROR_KINDS.map((kind) => (
            <li key={kind} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button
                variant={kind === 'coded-4xx' ? 'secondary' : 'destructive-outline'}
                loading={pending && running === kind}
                onClick={() => callApi(kind)}
              >
                {text.kinds[kind]}
              </Button>
              {results[kind] !== undefined ? (
                <span role="status" className="text-sm text-muted-foreground">
                  {text.result.replace('{status}', String(results[kind]))}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </Section>

      <Section title={text.serverSection}>
        <Button variant="destructive-outline" asChild>
          <Link href={`/${locale}/__debug/errors?throw=server-component`} prefetch={false}>
            {text.throwInServerComponent}
          </Link>
        </Button>
      </Section>
    </div>
  );
}

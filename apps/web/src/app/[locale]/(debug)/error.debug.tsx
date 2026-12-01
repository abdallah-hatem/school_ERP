'use client';

import { RouteError } from '@/shared/components/layout/route-error';

/** The debug page's error screen (docs/ERROR_TRACKING.md): the app's own, reporting like every boundary. */
export default function DebugError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex min-h-dvh flex-col bg-background px-4 py-8">
      <RouteError error={error} reset={reset} showHome={false} />
    </main>
  );
}

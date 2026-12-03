'use client';

import { usePathname } from 'next/navigation';
import { JobApplicationsPageSkeleton, JobDetailsPageSkeleton, JobHistoryPageSkeleton } from '@/modules/recruitment';

/**
 * First visit to a job's page (`/recruitment/jobs/<id>[/<tab>]`): this boundary wraps the page's
 * layout, so on a hard load (or coming from the jobs list) it is what shows — never a tab's own
 * `loading.tsx`. It draws the tab being opened. Tab switches never reach it.
 *
 * It lives in the `(page)` group so it doesn't wrap `edit/`: the edit form's layout reads the job's
 * status first, so its own `loading.tsx` draws the action bar the form will have.
 */
export default function JobLoading() {
  // `/<locale>/recruitment/jobs/<id>/<tab>`
  const segment = usePathname()?.split('/')[5] ?? '';
  if (segment === 'details') return <JobDetailsPageSkeleton />;
  if (segment === 'history') return <JobHistoryPageSkeleton />;
  return <JobApplicationsPageSkeleton />;
}

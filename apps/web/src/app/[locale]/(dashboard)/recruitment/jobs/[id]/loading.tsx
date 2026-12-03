'use client';

import { usePathname } from 'next/navigation';
import { JobApplicationsPageSkeleton, JobDetailsPageSkeleton, JobFormSkeleton, JobHistoryPageSkeleton } from '@/modules/recruitment';

/**
 * First visit to anything under `/recruitment/jobs/<id>`: this boundary wraps the job page's layout
 * and the edit form, so on a hard load (or coming from the jobs list) it is what shows — never a
 * tab's own `loading.tsx`. It draws the page being opened. Tab switches never reach it.
 */
export default function JobLoading() {
  // `/<locale>/recruitment/jobs/<id>/<tab>`
  const segment = usePathname()?.split('/')[5] ?? '';
  if (segment === 'edit') return <JobFormSkeleton />;
  if (segment === 'details') return <JobDetailsPageSkeleton />;
  if (segment === 'history') return <JobHistoryPageSkeleton />;
  return <JobApplicationsPageSkeleton />;
}

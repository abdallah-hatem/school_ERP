'use client';

import { usePathname } from 'next/navigation';
import { ApplicationHistoryPageSkeleton, ApplicationPageSkeleton } from '@/modules/recruitment';

/**
 * First visit to anything under `/recruitment/applications/<id>`: the header and tabs over the
 * opened tab. Tab switches never reach it — the layout stays mounted.
 */
export default function ApplicationLoading() {
  // `/<locale>/recruitment/applications/<id>/<tab>`
  const segment = usePathname()?.split('/')[5] ?? '';
  if (segment === 'history') return <ApplicationHistoryPageSkeleton />;
  return <ApplicationPageSkeleton />;
}

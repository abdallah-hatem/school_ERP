'use client';

import { usePathname } from 'next/navigation';
import { NewEmployeeSignedContract } from '@/modules/hr/contracts';
import { ApplicationEmployeePageSkeleton, ApplicationHistoryPageSkeleton, ApplicationPageSkeleton } from '@/modules/recruitment';

/**
 * First visit to anything under `/recruitment/applications/<id>`: the header and tabs over the
 * opened tab, or the Create employee record form (no tabs). Tab switches never reach it — the
 * layout stays mounted.
 */
export default function ApplicationLoading() {
  // `/<locale>/recruitment/applications/<id>/<tab>`
  const segment = usePathname()?.split('/')[5] ?? '';
  if (segment === 'history') return <ApplicationHistoryPageSkeleton />;
  if (segment === 'employee') return <ApplicationEmployeePageSkeleton contractExtra={<NewEmployeeSignedContract />} />;
  return <ApplicationPageSkeleton />;
}

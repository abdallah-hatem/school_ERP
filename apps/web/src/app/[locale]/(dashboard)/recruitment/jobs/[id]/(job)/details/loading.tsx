import { JobDetailsSkeleton } from '@/modules/recruitment';

/** Switching to the Details tab: only the tab (the layout's header stays). */
export default function JobDetailsLoading() {
  return <JobDetailsSkeleton />;
}

import { JobApplicationsSkeleton } from '@/modules/recruitment';

/** Switching to the Applications tab: only the tab (the layout's header stays). */
export default function JobApplicationsLoading() {
  return <JobApplicationsSkeleton />;
}

import { JobHistorySkeleton } from '@/modules/recruitment';

/** Switching to the History tab: only the tab's timeline (the layout's header stays). */
export default function JobHistoryLoading() {
  return <JobHistorySkeleton />;
}

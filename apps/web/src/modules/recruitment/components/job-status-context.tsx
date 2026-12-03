'use client';

import type { JobStatus } from '@school-erp/shared';
import { createContext, useContext, type ReactNode } from 'react';

const JobStatusContext = createContext<JobStatus | undefined>(undefined);

/**
 * The edited job's status, from the edit route's layout to its loading skeleton: a draft's form
 * ends in Save draft and Publish, a published one's in Save changes, and the skeleton draws the
 * same bar. Undefined when the layout couldn't read the job (the page then says why).
 */
export function JobStatusProvider({ status, children }: { status: JobStatus | undefined; children: ReactNode }) {
  return <JobStatusContext.Provider value={status}>{children}</JobStatusContext.Provider>;
}

export function useEditedJobStatus(): JobStatus | undefined {
  return useContext(JobStatusContext);
}

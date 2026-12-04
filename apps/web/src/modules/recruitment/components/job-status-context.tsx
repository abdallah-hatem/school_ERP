'use client';

import type { JobStatus } from '@school-erp/shared';
import { createContext, useContext, type ReactNode } from 'react';

/**
 * What the edit form's skeleton needs to take the loaded form's shape: the job's status (a draft's
 * form ends in Save draft and Publish, a published one's in Save changes), how many questions it
 * has and whether they are locked (the locked note in place of the intro, no move/remove buttons).
 * Nothing the person wrote — only counts and flags.
 */
export interface EditedJobShape {
  status: JobStatus;
  questions: number;
  questionsLocked: boolean;
}

const EditedJobContext = createContext<EditedJobShape | undefined>(undefined);

/**
 * The edited job's shape, from the edit route's layout to its loading skeleton. Undefined when the
 * layout couldn't read the job (the page then says why).
 */
export function JobStatusProvider({ shape, children }: { shape: EditedJobShape | undefined; children: ReactNode }) {
  return <EditedJobContext.Provider value={shape}>{children}</EditedJobContext.Provider>;
}

export function useEditedJobShape(): EditedJobShape | undefined {
  return useContext(EditedJobContext);
}

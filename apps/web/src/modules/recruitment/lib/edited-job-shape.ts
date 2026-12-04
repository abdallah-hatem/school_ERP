import type { Job } from '@school-erp/shared';
import type { ApiResult } from '@/lib/types';
import type { EditedJobShape } from '../components/job-status-context';

/**
 * What the edit route's layout hands its loading skeleton (`EditJobLayout`): the job's status, its
 * question count and whether the questions are locked — counts and flags, nothing anyone wrote.
 * Undefined when the job couldn't be read (the page then says why).
 */
export function editedJobShape(res: ApiResult<Job>): EditedJobShape | undefined {
  const job = res.success ? res.data : undefined;
  return job ? { status: job.status, questions: job.questions.length, questionsLocked: job.questionsLocked } : undefined;
}

/**
 * The cache tags of the recruitment screens: every job read is tagged with `JOBS_TAG`, and a job
 * write expires it. The pickers' lists carry the tags Settings expires when a list changes.
 */
export const JOBS_TAG = 'recruitment-jobs';
/** Every applications read (a job's list, one application); an application write expires it and the jobs tag. */
export const APPLICATIONS_TAG = 'recruitment-applications';
export const LISTS_TAGS = ['stages', 'departments', 'job-titles'];
/** HR's employees reads (HR's own tag): creating an employee from an application expires it. */
export const EMPLOYEES_TAG = 'hr-employees';

/**
 * The cache tags of the recruitment screens: every job read is tagged with `JOBS_TAG`, and a job
 * write expires it. The pickers' lists carry the tags Settings expires when a list changes.
 */
export const JOBS_TAG = 'recruitment-jobs';
export const LISTS_TAGS = ['stages', 'departments', 'job-titles'];

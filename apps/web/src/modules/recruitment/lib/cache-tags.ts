/**
 * The cache tags of the recruitment screens: every job read is tagged with `JOBS_TAG`, and a job
 * write expires it. The pickers' lists carry the tags Settings expires when a list changes.
 */
export const JOBS_TAG = 'recruitment-jobs';
/** Every applications read (a job's list, one application); an application write expires it and the jobs tag. */
export const APPLICATIONS_TAG = 'recruitment-applications';
export const LISTS_TAGS = ['stages', 'departments', 'job-titles'];
/** The school's interview round types (Settings → Recruitment expires it on a change). */
export const INTERVIEW_TYPES_TAG = 'interview-types';

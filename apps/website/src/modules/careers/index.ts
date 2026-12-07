// The careers module's front door: the routes in src/app import only from here.
export { CareersListPage } from './pages/careers-list-page';
export { JobPage } from './pages/job-page';
export { JobNotFoundPage } from './pages/job-not-found-page';
export { ApplyPage } from './pages/apply-page';
export { ThanksPage } from './pages/thanks-page';
export { PrivacyPage } from './pages/privacy-page';
// The status pages (429, 503) and their whole-document answers: also through `status-pages.ts`,
// the client-safe door.
export * from './status-pages';
export { privacyPath } from '@/shared/i18n/config';
export { careersTranslator, CAREERS_MESSAGES } from './i18n';
export { allOpenJobs, jobByPublicId, openJobsPage } from './apis';
// The application form's route handlers (src/app/careers/api/…): server-only.
export { applyDeps, formTokenDeps, handleApply, handleFormToken } from './apply/apply';
export { schoolToday } from './lib/dates';
export { applyPath, isClosed, jobPath, listPath, parsePageParam, textIn, thanksPath } from './lib/jobs';
export { listPageRedirect, resolveJobRoute } from './lib/routes';
export { jobPostingJsonLd, serializeJsonLd } from './lib/job-posting';
export { plainTextSummary } from './lib/plain-text';
export { sitemapResponse } from './lib/sitemap';

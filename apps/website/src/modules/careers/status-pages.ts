/*
 * The careers module's second front door: its status pages, free of server-only code, so the
 * browser's error boundaries (`app/[locale]/error.tsx`, `app/global-error.tsx`) and the proxy can
 * import them without pulling in the ERP client (`index.ts` re-exports `apis.ts`, which is
 * `server-only`). Routes and pages may import these from `index.ts` too.
 */
export { CareersUnavailablePage } from './pages/careers-unavailable-page';
export { TooManyTriesPage } from './pages/too-many-tries-page';
export {
  careersUnavailableAnswer,
  statusResponse,
  tooManyTriesAnswer,
  type StatusAnswer,
  type StatusSchool,
} from './pages/status-document';
export { careersTranslator } from './i18n';
export { CAREERS_UNAVAILABLE_RETRY_AFTER_SECONDS, minutesToWait } from './lib/status';

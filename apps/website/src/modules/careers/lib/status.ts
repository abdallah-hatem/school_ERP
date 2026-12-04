import { HOME_SECTION, type Locale } from '@/shared/i18n/config';

/*
 * The numbers behind the status pages, pure (`status.test.ts`). Like the pages themselves, free of
 * `@school-erp/shared`: the browser's error boundaries import them, and the shared barrel carries
 * the ERP's internal path (the client-bundle check refuses it).
 */

/** The open jobs (`/<lang>/careers`), where a status page's link goes back to. */
export function careersHome(locale: Locale): string {
  return `/${locale}/${HOME_SECTION}`;
}

/** How long a "careers unavailable" answer tells a browser or crawler to wait (`Retry-After`, seconds). */
export const CAREERS_UNAVAILABLE_RETRY_AFTER_SECONDS = 60;

/** A wait in whole minutes for the 429 page: rounded up (G-12), at least 1. */
export function minutesToWait(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 1;
  return Math.max(1, Math.ceil(seconds / 60));
}

/** A `Retry-After` value: whole seconds, at least 1. */
export function retryAfterHeader(seconds: number): string {
  return String(Number.isFinite(seconds) && seconds > 1 ? Math.ceil(seconds) : 1);
}

/**
 * A same-site path for a link on a status page, or null: it must be a path on this site
 * (`/…`), never `//host` or `/\host`, which a browser reads as another site.
 */
export function sitePath(path: string): string | null {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  return path;
}

/** Sections that need a session: the folders of `app/[locale]/(dashboard)` and `(auth)/set-password`. */
const SIGNED_IN_SECTIONS = [
  'account',
  'accounting',
  'activity',
  'contracts',
  'employees',
  'lateness',
  'payroll',
  'penalties',
  'recruitment',
  'roles',
  'set-password',
  'settings',
  'users',
] as const;

/**
 * Error tracking's debug page (`/__debug/errors`, docs/ERROR_TRACKING.md): a section only in a build
 * made with ERROR_TEST_ROUTES=1 (local or dev); otherwise its address is the plain 404, signed in or not.
 */
export const DEBUG_SECTIONS: readonly string[] = ['__debug'];

/** Smoke-only dashboard sections (`page.e2e.tsx`): routes only in `NEXT_PUBLIC_E2E_HOOKS` builds. */
export const E2E_SECTIONS: readonly string[] = ['e2e'];

/**
 * The first path segment of every page under `/<locale>/` that a signed-out visitor is sent to sign
 * in for (`login` itself is guest-only). Any other segment is shown the "Page not found" screen
 * (with Sign in) instead, since no sign-in could open it. A deeper wrong address inside a known
 * section (`/en/employees/x/y`) still goes to sign in, so it reveals nothing.
 * `routes.test.ts` fails when a segment of any route group is in neither this list nor its public
 * allow-list, and when a route group appears that it doesn't know.
 */
export const APP_SECTIONS: ReadonlySet<string> = new Set([
  ...SIGNED_IN_SECTIONS,
  'login',
  ...(process.env.NEXT_PUBLIC_E2E_HOOKS === 'true' ? E2E_SECTIONS : []),
  // Only in a build that has the debug page (next.config.ts inlines this at build time).
  ...(process.env.ERROR_TEST_ROUTES_BUILT === '1' ? DEBUG_SECTIONS : []),
]);

/** `page` is the path after the locale (`/`, `/employees/12`). True when no section of the app starts it. */
export function isUnknownSection(page: string): boolean {
  if (page === '/') return false;
  const section = page.split('/')[1] ?? '';
  return !APP_SECTIONS.has(section);
}

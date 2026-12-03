/**
 * Whether the debug routes answer (docs/ERROR_TRACKING.md → The debug routes): `ERROR_TEST_ROUTES=1`
 * and an environment named `local` or `dev` — never testing or prod, and not an unnamed one (it
 * could be prod).
 */
export function debugRoutesAllowed(env: Record<string, string | undefined>): boolean {
  const environment = (env.SENTRY_ENVIRONMENT ?? env.NEXT_PUBLIC_SENTRY_ENVIRONMENT)?.trim();
  return env.ERROR_TEST_ROUTES === '1' && (environment === 'local' || environment === 'dev');
}

/**
 * What the smoke specs need from their environment. `pnpm smoke` (scripts/smoke.sh) sets all of
 * it; pointing the specs at another environment only changes these variables.
 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`smoke: ${name} is not set — run the specs through \`pnpm smoke\``);
  return value;
}

export const env = {
  /** The web app the browser opens. */
  get baseUrl(): string {
    return process.env.BASE_URL ?? 'http://localhost:4181';
  },
  /** The API, called directly by the specs to read the state they meet. */
  get apiUrl(): string {
    return process.env.API_URL ?? 'http://localhost:4180';
  },
  /** The API's internal listener, where the careers website posts applications (specs do the same). */
  get internalApiUrl(): string {
    return process.env.INTERNAL_API_URL ?? 'http://127.0.0.1:4183';
  },
  /** The website's service key for that listener (generated per run by the smoke script). */
  get websiteServiceKey(): string {
    return required('WEBSITE_SERVICE_KEY');
  },
  /**
   * Whether the specs can submit applications: the key is set (`pnpm smoke`). Pointed at dev
   * without it, the checks that need a fresh application skip their screens instead of failing.
   */
  get canSubmitApplications(): boolean {
    return Boolean(process.env.WEBSITE_SERVICE_KEY);
  },
  /** The seeded HR admin's password (generated per run by the smoke script). */
  get adminPassword(): string {
    return required('SEED_ADMIN_PASSWORD');
  },
};

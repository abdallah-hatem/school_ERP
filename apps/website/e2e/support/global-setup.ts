import { ensureSmokeJobs, SMOKE_JOBS_ENV } from './jobs';

/**
 * Before any website spec: the smoke jobs in the ERP (two open, one closed), handed to the workers
 * through the environment. `pnpm smoke` gives API_URL and SEED_ADMIN_PASSWORD; without them (the
 * website run alone, no ERP) nothing is made and the specs that need jobs skip.
 */
export default async function globalSetup(): Promise<void> {
  const apiUrl = process.env.API_URL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!apiUrl || !password) return;
  process.env[SMOKE_JOBS_ENV] = JSON.stringify(await ensureSmokeJobs(apiUrl, password));
}

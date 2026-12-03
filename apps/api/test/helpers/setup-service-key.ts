/**
 * Runs `start` (an app boot) with the website's service keys set as given — unset when undefined —
 * then puts the env back. The keys are read once, when the app boots (`configuration()`), so each
 * boot is "a deployment with that env": a key rotation is booting again with new values. Keys are
 * made per run (never committed). Jest gives each suite its own `process.env`.
 */
export async function withWebsiteServiceKeys<T>(
  keys: { current?: string; next?: string },
  start: () => Promise<T>,
): Promise<T> {
  const saved = {
    WEBSITE_SERVICE_KEY: process.env.WEBSITE_SERVICE_KEY,
    WEBSITE_SERVICE_KEY_NEXT: process.env.WEBSITE_SERVICE_KEY_NEXT,
  };
  const set = (name: keyof typeof saved, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  set('WEBSITE_SERVICE_KEY', keys.current);
  set('WEBSITE_SERVICE_KEY_NEXT', keys.next);
  try {
    return await start();
  } finally {
    set('WEBSITE_SERVICE_KEY', saved.WEBSITE_SERVICE_KEY);
    set('WEBSITE_SERVICE_KEY_NEXT', saved.WEBSITE_SERVICE_KEY_NEXT);
  }
}

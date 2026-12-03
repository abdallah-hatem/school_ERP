const NAMES = ['WEBSITE_SERVICE_KEY', 'WEBSITE_SERVICE_KEY_NEXT', 'INTERNAL_PORT'] as const;

/**
 * Runs `start` (an app boot) with the website's service keys set as given — unset when undefined —
 * and the internal listener on any free port (`INTERNAL_PORT=0`, unless `internalPort` says
 * otherwise; null = none), then puts the env back. The values are read once, when the app boots
 * (`configuration()`), so each boot is "a deployment with that env": a key rotation is booting
 * again with new values. Keys are made per run (never committed). Jest gives each suite its own
 * `process.env`.
 */
export async function withWebsiteServiceKeys<T>(
  keys: { current?: string; next?: string; internalPort?: string | null },
  start: () => Promise<T>,
): Promise<T> {
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const set = (name: (typeof NAMES)[number], value: string | undefined | null) => {
    if (value === undefined || value === null) delete process.env[name];
    else process.env[name] = value;
  };
  set('WEBSITE_SERVICE_KEY', keys.current);
  set('WEBSITE_SERVICE_KEY_NEXT', keys.next);
  set('INTERNAL_PORT', keys.internalPort === undefined ? '0' : keys.internalPort);
  try {
    return await start();
  } finally {
    for (const [name, value] of saved) set(name, value);
  }
}

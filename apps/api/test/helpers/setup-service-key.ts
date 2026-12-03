const NAMES = ['WEBSITE_SERVICE_KEY', 'WEBSITE_SERVICE_KEY_NEXT', 'INTERNAL_PORT'] as const;

/** Other env values a test deployment may set for its boot (put back afterwards). */
const EXTRA_NAMES = ['INTERNAL_REQUEST_TIMEOUT_MS', 'INTERNAL_HEADERS_TIMEOUT_MS', 'DATABASE_URL'] as const;
type ExtraName = (typeof EXTRA_NAMES)[number];

/**
 * Runs `start` (an app boot) with the website's service keys set as given — unset when undefined —
 * and the internal listener on any free port (`INTERNAL_PORT=0`, unless `internalPort` says
 * otherwise; null = none), then puts the env back. The values are read once, when the app boots
 * (`configuration()`), so each boot is "a deployment with that env": a key rotation is booting
 * again with new values. Keys are made per run (never committed). Jest gives each suite its own
 * `process.env`. `extra`: a few more env values for this boot (the internal listener's time limits,
 * a database URL with a smaller pool).
 */
export async function withWebsiteServiceKeys<T>(
  keys: { current?: string; next?: string; internalPort?: string | null },
  start: () => Promise<T>,
  extra: Partial<Record<ExtraName, string>> = {},
): Promise<T> {
  const saved = [...NAMES, ...EXTRA_NAMES].map((name) => [name, process.env[name]] as const);
  const set = (name: (typeof NAMES)[number] | ExtraName, value: string | undefined | null) => {
    if (value === undefined || value === null) delete process.env[name];
    else process.env[name] = value;
  };
  set('WEBSITE_SERVICE_KEY', keys.current);
  set('WEBSITE_SERVICE_KEY_NEXT', keys.next);
  set('INTERNAL_PORT', keys.internalPort === undefined ? '0' : keys.internalPort);
  for (const name of EXTRA_NAMES) if (extra[name] !== undefined) set(name, extra[name]);
  try {
    return await start();
  } finally {
    for (const [name, value] of saved) set(name, value);
  }
}

/** The e2e database's URL as this run has it (for a boot with a different pool size). */
export function e2eDatabaseUrlWith(params: Record<string, string>): string {
  const url = new URL(process.env.DATABASE_URL ?? '');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

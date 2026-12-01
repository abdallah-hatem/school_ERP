import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadDotEnv } from './error-tracking';

describe('loadDotEnv — instrument.ts sees a DSN set only in .env', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dotenv-'));
  const file = join(dir, '.env');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('reads .env into the environment, without overriding a variable already set', () => {
    writeFileSync(file, 'SENTRY_DSN=https://k@gt.example.test/1\nSENTRY_ENVIRONMENT=dev\n');
    const env: Record<string, string | undefined> = { SENTRY_ENVIRONMENT: 'local' };
    expect(loadDotEnv(file, env)).toEqual(['SENTRY_DSN']);
    expect(env).toEqual({ SENTRY_DSN: 'https://k@gt.example.test/1', SENTRY_ENVIRONMENT: 'local' });
  });

  it('no .env file is fine', () => {
    const env: Record<string, string | undefined> = {};
    expect(loadDotEnv(join(dir, 'missing.env'), env)).toEqual([]);
    expect(env).toEqual({});
  });
});

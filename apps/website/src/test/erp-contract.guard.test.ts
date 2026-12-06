import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { websiteReadSchemas, type WebsiteReadRoute } from '@school-erp/shared';
import { describe, expect, it } from 'vitest';
import { readErpAnswer } from '@/lib/erp/erp';

/*
 * Guard: the website and the API ship independently (docs/ARCHITECTURE.md), so within v1 the API
 * may add fields and a website built before them must keep working (owner, 2026-12-05;
 * docs/CONVENTIONS.md → Website contract). Two halves:
 *  - every endpoint the website reads (`websiteReadSchemas`) accepts a valid answer with an unknown
 *    field added at every level, and drops it;
 *  - the website reads ERP answers through `readErpAnswer` only: no other file names the contract's
 *    schemas, and `lib/erp/erp.ts` parses with them in that one place. (The strict schemas are the
 *    ERP's own output check; the website never uses them.)
 */

const school = {
  name: { en: 'Test School', ar: 'مدرسة' },
  defaultLanguage: 'en',
  logo: { version: 'abc123' },
  address: { en: null, ar: null },
  careersIntro: { en: 'Hi', ar: null },
  privacyNotice: { en: 'Notice', ar: 'إشعار', version: 2, retentionMonths: 12 },
  captcha: { enabled: false },
  limits: { submissionsPerIpPerHour: 60, submissionsPerIpEmailPerHour: 3 },
};
const summary = {
  publicId: 'ab12cd34',
  slug: 'math-teacher',
  title: { en: 'Math teacher', ar: 'معلم رياضيات' },
  department: { en: 'Teaching', ar: 'تدريس' },
  stage: { en: 'Primary', ar: 'الابتدائية' },
  otherStages: [{ en: 'Preparatory', ar: 'الإعدادية' }],
  employmentType: 'FULL_TIME',
  openings: 2,
  deadline: '2026-12-31',
  publishedAt: '2026-12-01T08:00:00.000Z',
};
const detail = {
  ...summary,
  status: 'OPEN',
  description: { en: 'Teach', ar: null },
  requirements: { en: null, ar: null },
  questions: [{ id: '0b9f6f6e-4f0a-4c1b-9a43-1f6d1c0f3b7e', label: { en: 'a', ar: 'b' }, type: 'YES_NO', required: true }],
  closedAt: null,
};

/** A valid answer for each endpoint — a new endpoint fails here until it has one. */
const ANSWERS: Record<WebsiteReadRoute, unknown> = {
  'GET /school': school,
  'GET /jobs': { items: [summary], total: 1, page: 1, limit: 20 },
  'GET /jobs/:publicId': detail,
  'POST /jobs/:publicId/applications': { received: true },
};

/** The answer with `addedLater` put into every object, however deep. */
function withAddedField(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withAddedField);
  if (value && typeof value === 'object') {
    return { ...Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withAddedField(v)])), addedLater: { any: 'thing' } };
  }
  return value;
}
const envelope = (data: unknown) => ({ success: true, statusCode: 200, data });

describe('the website reads an answer from a newer API (additive fields within v1)', () => {
  it('every endpoint the website reads has an answer here', () => {
    expect(Object.keys(ANSWERS).sort()).toEqual(Object.keys(websiteReadSchemas).sort());
  });

  it.each(Object.keys(websiteReadSchemas) as WebsiteReadRoute[])('%s: unknown fields at every level are dropped, the rest kept', (endpoint) => {
    const plain = readErpAnswer(endpoint, envelope(ANSWERS[endpoint]));
    expect(plain.success).toBe(true);
    const added = readErpAnswer(endpoint, { ...envelope(withAddedField(ANSWERS[endpoint])), addedLater: 1 });
    expect(added).toEqual(plain);
    expect(JSON.stringify(added)).not.toContain('addedLater');
  });

  it('a wrong shape still fails (a missing field, a wrong type)', () => {
    expect(readErpAnswer('GET /jobs/:publicId', envelope({ ...detail, openings: '2' })).success).toBe(false);
    const noTitle = Object.fromEntries(Object.entries(summary).filter(([key]) => key !== 'title'));
    expect(readErpAnswer('GET /jobs', envelope({ items: [noTitle], total: 1, page: 1, limit: 20 })).success).toBe(false);
  });
});

const SRC = fileURLToPath(new URL('..', import.meta.url));
const CONTRACT_SCHEMAS = /\b(website\w*Schema|websiteReadSchemas|websiteApiSuccessSchema)\b/g;
/** Schemas the website may name anywhere: the error envelope and the submission id (not answers' data). */
const ALLOWED = new Set(['websiteApiErrorSchema', 'websiteSubmissionIdSchema']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test(-util)?\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('the website reads ERP answers through readErpAnswer only', () => {
  it('no file but lib/erp/erp.ts names a contract schema; there, only readErpAnswer parses with them', () => {
    const misuse: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const code = readFileSync(file, 'utf8');
      const names = [...code.matchAll(CONTRACT_SCHEMAS)].map((m) => m[1]!).filter((n) => !ALLOWED.has(n));
      const rel = relative(SRC, file);
      if (rel !== join('lib', 'erp', 'erp.ts')) {
        misuse.push(...names.map((n) => `${rel}: ${n}`));
        continue;
      }
      // erp.ts: imported once, used once each — inside readErpAnswer.
      const body = code.slice(code.indexOf('export function readErpAnswer'));
      const fn = body.slice(0, body.indexOf('\n}\n'));
      for (const n of names.filter((x) => x !== 'websiteApiSuccessSchema' && x !== 'websiteReadSchemas')) misuse.push(`${rel}: ${n} (use readErpAnswer)`);
      for (const n of ['websiteApiSuccessSchema', 'websiteReadSchemas']) {
        const uses = code.split(n).length - 1;
        if (uses !== 2 || !fn.includes(n)) misuse.push(`${rel}: ${n} used outside readErpAnswer (${uses - 1} uses)`);
      }
    }
    expect(misuse).toEqual([]);
  });
});

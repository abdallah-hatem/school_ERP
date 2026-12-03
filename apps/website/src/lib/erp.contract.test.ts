import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createErpClient, type ErpClient } from './erp';

/*
 * The ERP client over real HTTP, against a stub of the internal API (the real API runs in the
 * smoke job: `apps/website/e2e/03-erp.spec.ts`). What reaches the ERP: the key, `X-Applicant-Ip`,
 * the submission's bytes untouched — and none of the headers that tell the ERP's internal listener
 * "a proxy was on the way" (it refuses those: docs/ARCHITECTURE.md → The rule: no public ERP
 * endpoint).
 */

const KEY = 'contract-test-key-0123456789abcdefghijklmnop';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);

const SCHOOL = {
  name: { en: 'Stub School', ar: 'مدرسة' },
  defaultLanguage: 'ar',
  logo: { version: 'v9' },
  address: { en: null, ar: null },
  careersIntro: { en: null, ar: null },
  privacyNotice: { en: 'n', ar: 'ن', version: 1, retentionMonths: 12 },
  captcha: { enabled: false },
  limits: { submissionsPerIpPerHour: 60, submissionsPerIpEmailPerHour: 3 },
};

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

let server: Server;
let base = '';
const seen: Seen[] = [];

function reply(res: import('node:http').ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks) });
      if (req.headers.authorization !== `Service ${KEY}`) {
        return reply(res, 401, { success: false, statusCode: 401, error: 'SERVICE_KEY_INVALID', message: 'x' });
      }
      const url = req.url ?? '';
      if (req.method === 'GET' && url === '/internal/website/v1/school') return reply(res, 200, { success: true, statusCode: 200, data: SCHOOL });
      if (req.method === 'GET' && url === '/internal/website/v1/school/logo') {
        res.writeHead(200, { 'content-type': 'image/png', 'x-logo-version': 'v9', etag: '"v9"', 'content-length': String(PNG.length) });
        return res.end(PNG);
      }
      if (req.method === 'GET' && url === '/internal/website/v1/jobs/zz99zz99') {
        return reply(res, 404, { success: false, statusCode: 404, error: 'JOB_NOT_FOUND', message: 'x' });
      }
      if (req.method === 'POST' && url === '/internal/website/v1/jobs/ab12cd34/applications') {
        return reply(res, 201, { success: true, statusCode: 201, data: { received: true } });
      }
      if (req.method === 'POST' && url === '/internal/website/v1/jobs/busy0000/applications') {
        return reply(res, 503, { success: false, statusCode: 503, error: 'SERVICE_BUSY', message: 'x' }, { 'retry-after': '0' });
      }
      reply(res, 404, { success: false, statusCode: 404, error: 'NOT_FOUND', message: 'x' });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const ID = '0b8b8a3c-6d10-4c55-9d43-6f1c1b1e7c39';

const passThrough = <T>(_key: string[], _tags: string[], load: () => Promise<T>) => load();

function client(key = KEY): ErpClient {
  return createErpClient({
    config: { baseUrl: base, serviceKey: key },
    fetch: (input, init) => fetch(input, init),
    cache: passThrough,
    report: () => undefined,
    sleep: async () => undefined,
    now: Date.now,
  });
}

const PROXY_HEADERS = /^(x-forwarded-.*|x-real-ip|forwarded|via|cf-.*|true-client-ip)$/;

describe('erp over HTTP (a stub of the internal API)', () => {
  it('the school profile: validated, with the key and the visitor’s IP, no proxy header', async () => {
    seen.length = 0;
    expect(await client().school('41.33.2.1')).toEqual(SCHOOL);
    const req = seen[0]!;
    expect(req.headers['x-applicant-ip']).toBe('41.33.2.1');
    expect(Object.keys(req.headers).filter((h) => PROXY_HEADERS.test(h))).toEqual([]);
  });

  it('the logo’s bytes and version', async () => {
    expect(await client().logo(null)).toEqual({ version: 'v9', png: new Uint8Array(PNG) });
  });

  it('a job’s 404 → JOB_NOT_FOUND', async () => {
    await expect(client().job('zz99zz99', null)).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
  });

  it('a wrong key → ERP_UNAVAILABLE (key-rejected)', async () => {
    await expect(client('wrong-key-wrong-key-wrong-key-wrong-key').school(null)).rejects.toMatchObject({
      code: 'ERP_UNAVAILABLE',
      details: { reason: 'key-rejected' },
    });
  });

  it('nobody listening → ERP_UNAVAILABLE (network)', async () => {
    const dead = createErpClient({
      config: { baseUrl: 'http://127.0.0.1:9', serviceKey: KEY },
      fetch: (input, init) => fetch(input, init),
      cache: passThrough,
      report: () => undefined,
      sleep: async () => undefined,
    now: Date.now,
    });
    await expect(dead.school(null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE', details: { reason: 'network' } });
  });

  it('the submission: the multipart bytes arrive untouched, with its content type, `X-Applicant-Ip` and `Idempotency-Key`', async () => {
    seen.length = 0;
    const form = new FormData();
    form.append('application', JSON.stringify({ fullName: 'Sara', email: 'sara@x.com' }));
    form.append('cv', new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3])], { type: 'application/pdf' }), 'cv.pdf');
    const encoded = new Response(form);
    const contentType = encoded.headers.get('content-type')!;
    const body = new Uint8Array(await encoded.arrayBuffer());
    expect(await client().submitApplication({ publicId: 'ab12cd34', body, contentType, applicantIp: '2001:db8::7', submissionId: ID })).toEqual({
      received: true,
    });
    const req = seen[0]!;
    expect(req.method).toBe('POST');
    expect(req.headers['content-type']).toBe(contentType);
    expect(req.headers['content-length']).toBe(String(body.byteLength));
    expect(req.headers['x-applicant-ip']).toBe('2001:db8::7');
    expect(req.headers['idempotency-key']).toBe(ID);
    expect(new Uint8Array(req.body)).toEqual(body);
    expect(Object.keys(req.headers).filter((h) => PROXY_HEADERS.test(h))).toEqual([]);
  });

  it('SERVICE_BUSY twice: retried once, then answered as SERVICE_BUSY', async () => {
    seen.length = 0;
    await expect(
      client().submitApplication({ publicId: 'busy0000', body: new Uint8Array([1]), contentType: 'multipart/form-data; boundary=x', applicantIp: '1.2.3.4', submissionId: ID }),
    ).rejects.toMatchObject({ code: 'SERVICE_BUSY' });
    expect(seen).toHaveLength(2);
    expect(seen.map((x) => x.headers['idempotency-key'])).toEqual([ID, ID]);
  });
});

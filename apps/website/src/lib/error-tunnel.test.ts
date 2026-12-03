import { describe, expect, it, vi } from 'vitest';
import {
  ERROR_TUNNEL_MAX_BYTES,
  ERROR_TUNNEL_TIMEOUT_MS,
  forwardErrorReport,
  parseDsn,
  tunnelConfigFrom,
  type TunnelConfig,
} from './error-tunnel';

/*
 * The GlitchTip tunnel: browser reports come to the website's own origin and go on to the
 * configured GlitchTip only — an envelope naming any other host, key or project is refused, the
 * target never comes from the request, and the size is capped.
 */

const BROWSER_DSN = 'https://pubkey@errors.example.com/7';

function envelope(dsn: string, padding = 0): string {
  return `${JSON.stringify({ event_id: 'e1', dsn, sent_at: '2026-12-03T10:00:00Z' })}\n{"type":"event"}\n{"message":"boom${'x'.repeat(padding)}"}`;
}

function post(body: BodyInit | null, headers: Record<string, string> = {}) {
  return new Request('https://careers.example.com/error-reports', { method: 'POST', body, headers: { 'x-forwarded-for': '1.2.3.4', ...headers }, duplex: 'half' } as RequestInit);
}

function setup(config: TunnelConfig | null = tunnelConfigFrom({ NEXT_PUBLIC_SENTRY_DSN: BROWSER_DSN }), upstream = () => new Response('{}', { status: 200 })) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return upstream();
  });
  const limiter = { hit: vi.fn<(visitor: string | null) => number | null>(() => null) };
  return { calls, limiter, run: (req: Request) => forwardErrorReport(req, { config, fetch: fetchFn as unknown as typeof fetch, limiter }) };
}

describe('error tunnel: configuration', () => {
  it('a DSN’s parts; a sub-path GlitchTip keeps its prefix', () => {
    expect(parseDsn(BROWSER_DSN)).toEqual({ origin: 'https://errors.example.com', pathPrefix: '', publicKey: 'pubkey', projectId: '7' });
    expect(parseDsn('https://k@host.example/glitchtip/12')?.pathPrefix).toBe('/glitchtip');
    for (const bad of [undefined, '', 'nope', 'https://host/7', 'https://k@host/abc', 'ftp://k@host/1']) expect(parseDsn(bad)).toBeNull();
  });

  it('forwards to the server’s DSN host (GlitchTip’s internal address) for the browser’s project', () => {
    expect(tunnelConfigFrom({ NEXT_PUBLIC_SENTRY_DSN: BROWSER_DSN, SENTRY_DSN: 'http://serverkey@glitchtip:8000/7' })?.upstream).toBe(
      'http://glitchtip:8000/api/7/envelope/',
    );
    expect(tunnelConfigFrom({ NEXT_PUBLIC_SENTRY_DSN: BROWSER_DSN })?.upstream).toBe('https://errors.example.com/api/7/envelope/');
  });

  it('no browser DSN: no tunnel (404), nothing forwarded', async () => {
    expect(tunnelConfigFrom({ SENTRY_DSN: 'http://k@glitchtip:8000/7' })).toBeNull();
    const { run, calls } = setup(null);
    expect((await run(post(envelope(BROWSER_DSN)))).status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});

describe('error tunnel: forwards only to the configured GlitchTip', () => {
  it('a report naming the browser’s DSN: forwarded as is, to the configured endpoint, nothing else from the request', async () => {
    const { run, calls } = setup();
    const body = envelope(BROWSER_DSN);
    const res = await run(post(body, { cookie: 'a=b', 'x-forwarded-for': '9.9.9.9' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://errors.example.com/api/7/envelope/');
    expect(new TextDecoder().decode(calls[0]?.init.body as Uint8Array)).toBe(body);
    const sent = new Headers(calls[0]?.init.headers);
    expect([...sent.keys()]).toEqual(['content-type']);
    expect(calls[0]?.init.redirect).toBe('error');
  });

  it.each([
    ['another host', 'https://pubkey@evil.example.com/7'],
    ['another key', 'https://otherkey@errors.example.com/7'],
    ['another project', 'https://pubkey@errors.example.com/8'],
    ['another scheme', 'http://pubkey@errors.example.com/7'],
    ['a path prefix', 'https://pubkey@errors.example.com/x/7'],
  ])('a report naming %s: 403, nothing forwarded', async (_what, dsn) => {
    const { run, calls } = setup();
    expect((await run(post(envelope(dsn)))).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('not an envelope, or no DSN in its header: 403', async () => {
    const { run, calls } = setup();
    for (const body of ['hello', '{"event_id":"e"}\n{}', '', '[]\n{}']) expect((await run(post(body))).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('GlitchTip down or failing: 502, never an error thrown at the page; a 5 s timeout', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    const failing = setup(undefined, () => new Response('', { status: 500 }));
    expect((await failing.run(post(envelope(BROWSER_DSN)))).status).toBe(502);
    expect(spy).toHaveBeenCalledWith(ERROR_TUNNEL_TIMEOUT_MS);
    spy.mockRestore();
    const down = setup(undefined, () => {
      throw new TypeError('fetch failed');
    });
    expect((await down.run(post(envelope(BROWSER_DSN)))).status).toBe(502);
  });
});

describe('error tunnel: caps', () => {
  it('a declared length over 256 KB: 413 before reading', async () => {
    const { run, calls } = setup();
    const res = await run(post(envelope(BROWSER_DSN), { 'content-length': String(ERROR_TUNNEL_MAX_BYTES + 1) }));
    expect(res.status).toBe(413);
    expect(calls).toHaveLength(0);
  });

  it('a body that grows past 256 KB (no or a lying length): 413, the rest not read', async () => {
    const { run, calls } = setup();
    let pulled = 0;
    const chunk = new Uint8Array(64 * 1024).fill(120);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        if (pulled > 100) controller.close();
        else controller.enqueue(chunk);
      },
    });
    expect((await run(post(stream))).status).toBe(413);
    expect(pulled).toBeLessThan(10);
    expect(calls).toHaveLength(0);
  });

  it('exactly 256 KB is read; a compressed body is refused (415)', async () => {
    const { run } = setup();
    const head = envelope(BROWSER_DSN);
    const body = head + ' '.repeat(ERROR_TUNNEL_MAX_BYTES - new TextEncoder().encode(head).byteLength);
    expect((await run(post(body))).status).toBe(200);
    expect((await run(post(envelope(BROWSER_DSN), { 'content-encoding': 'gzip' }))).status).toBe(415);
  });

  it('over the visitor’s limit: 429, nothing read or forwarded', async () => {
    const { run, calls, limiter } = setup();
    limiter.hit.mockReturnValue(30);
    expect((await run(post(envelope(BROWSER_DSN)))).status).toBe(429);
    expect(limiter.hit).toHaveBeenCalledWith('1.2.3.4');
    expect(calls).toHaveLength(0);
  });
});

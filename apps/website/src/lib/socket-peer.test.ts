import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installSocketPeerHeader } from './socket-peer';
import { SOCKET_PEER_HEADER, visitorIp } from './visitor-ip';

/*
 * The visitor's IP when no trusted proxy is in front (`TRUST_PROXY` unset): the socket's own peer,
 * stamped on every request by the server — a visitor's `X-Forwarded-For`, or their own copy of the
 * peer header, changes nothing. A real HTTP server on a free port.
 */

let server: Server;
let port = 0;

beforeAll(async () => {
  installSocketPeerHeader();
  installSocketPeerHeader(); // twice is once
  server = createServer((req, res) => {
    const ip = visitorIp(new Headers(req.headers as Record<string, string>), {});
    const trusted = visitorIp(new Headers(req.headers as Record<string, string>), { TRUST_PROXY: '1' });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ip, trusted, peer: req.headers[SOCKET_PEER_HEADER] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function get(headers: Record<string, string>): Promise<{ ip: string | null; trusted: string | null; peer: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/', headers }, (res) => {
      let body = '';
      res.on('data', (c: Buffer) => (body += c.toString()));
      res.on('end', () => resolve(JSON.parse(body)));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('visitor IP without a trusted proxy: the socket’s peer', () => {
  it('a spoofed X-Forwarded-For is ignored: the connection’s own address is the visitor', async () => {
    const seen = await get({ 'x-forwarded-for': '6.6.6.6' });
    expect(seen.ip).toBe('127.0.0.1');
    // The same spoof would be believed behind a proxy — which is why TRUST_PROXY is only set behind Traefik.
    expect(seen.trusted).toBe('6.6.6.6');
  });

  it('a visitor’s own copy of the peer header is overwritten', async () => {
    const seen = await get({ [SOCKET_PEER_HEADER]: '6.6.6.6' });
    expect(seen.ip).toBe('127.0.0.1');
    expect(seen.peer).not.toContain('6.6.6.6');
  });
});

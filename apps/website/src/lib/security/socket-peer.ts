import http from 'node:http';
import { SOCKET_PEER_HEADER } from './visitor-ip';

/*
 * The connection's own peer address, as a header the app can read (`SOCKET_PEER_HEADER`). Next
 * gives the app headers only, and fills `X-Forwarded-For` with the socket's address only when the
 * request carries none — so without this a visitor who writes their own `X-Forwarded-For` would
 * choose their IP. Every request's header is overwritten here before Next sees it: whatever a
 * visitor sent under that name is gone. Installed once, from `instrumentation.ts` (Node runtime).
 */

const INSTALLED = Symbol.for('school-erp.website.socket-peer');

type Emit = typeof http.Server.prototype.emit;

/** Stamps every incoming request of every `http.Server` in this process with its socket's peer. */
export function installSocketPeerHeader(server: { prototype: { emit: Emit } } = http.Server): void {
  const proto = server.prototype as { emit: Emit; [INSTALLED]?: true };
  if (proto[INSTALLED]) return;
  const original = proto.emit;
  proto.emit = function emit(this: http.Server, event: string | symbol, ...args: unknown[]) {
    if (event === 'request') {
      const req = args[0] as http.IncomingMessage | undefined;
      if (req?.headers) req.headers[SOCKET_PEER_HEADER] = req.socket?.remoteAddress ?? '';
    }
    return (original as (this: http.Server, event: string | symbol, ...rest: unknown[]) => boolean).call(this, event, ...args);
  } as Emit;
  proto[INSTALLED] = true;
}

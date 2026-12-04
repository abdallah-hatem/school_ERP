/*
 * Reading a body within a cap and a deadline: the website never holds more than it allows (the
 * application's 5 MB + 64 KB, the error tunnel's 256 KB, the logo's 4 MB), whatever
 * `Content-Length` claimed, and never waits for ever on a sender that stalls — nor, with an idle
 * limit, on one that drips a byte now and then to hold its place.
 */

export type BodyRead = { ok: true; bytes: Uint8Array } | { ok: false; reason: 'too-large' | 'timeout' };

/**
 * Reads `body` whole. Stops — and cancels the rest — once it passes `limit` bytes (`too-large`),
 * when `deadlineMs` runs out, or when no byte arrives for `idleMs` (both `timeout`).
 */
export async function readWithin(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  deadlineMs?: number,
  idleMs?: number,
): Promise<BodyRead> {
  if (!body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = body.getReader();
  let timedOut = false;
  const cancel = () => void reader.cancel().catch(() => undefined);
  const stop = () => {
    timedOut = true;
    cancel();
  };
  const deadline = deadlineMs !== undefined ? AbortSignal.timeout(deadlineMs) : null;
  deadline?.addEventListener('abort', stop, { once: true });
  let idle: ReturnType<typeof setTimeout> | undefined;
  const armIdle = () => {
    if (idleMs === undefined) return;
    clearTimeout(idle);
    idle = setTimeout(stop, idleMs);
  };
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    armIdle();
    for (;;) {
      if (timedOut || deadline?.aborted) return { ok: false, reason: 'timeout' };
      const { done, value } = await reader.read();
      if (timedOut || deadline?.aborted) return { ok: false, reason: 'timeout' };
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        cancel();
        return { ok: false, reason: 'too-large' };
      }
      chunks.push(value);
      if (value.byteLength > 0) armIdle();
    }
  } catch {
    // A cancelled or broken stream: a timer's, or the sender went away.
    return { ok: false, reason: 'timeout' };
  } finally {
    deadline?.removeEventListener('abort', stop);
    clearTimeout(idle);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: out };
}

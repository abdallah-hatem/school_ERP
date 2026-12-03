/*
 * Reading a body within a cap and a deadline: the website never holds more than it allows (the
 * application's 5 MB + 64 KB, the error tunnel's 256 KB, the logo's 4 MB), whatever
 * `Content-Length` claimed, and never waits for ever on a sender that stalls.
 */

export type BodyRead = { ok: true; bytes: Uint8Array } | { ok: false; reason: 'too-large' | 'timeout' };

/**
 * Reads `body` whole. Stops — and cancels the rest — once it passes `limit` bytes (`too-large`) or
 * when `deadlineMs` runs out (`timeout`).
 */
export async function readWithin(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  deadlineMs?: number,
): Promise<BodyRead> {
  if (!body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = body.getReader();
  const signal = deadlineMs !== undefined ? AbortSignal.timeout(deadlineMs) : null;
  const stop = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener('abort', stop, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      if (signal?.aborted) return { ok: false, reason: 'timeout' };
      const { done, value } = await reader.read();
      if (signal?.aborted) return { ok: false, reason: 'timeout' };
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        stop();
        return { ok: false, reason: 'too-large' };
      }
      chunks.push(value);
    }
  } catch {
    // A cancelled or broken stream: the deadline's, or the sender went away.
    return { ok: false, reason: 'timeout' };
  } finally {
    signal?.removeEventListener('abort', stop);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: out };
}

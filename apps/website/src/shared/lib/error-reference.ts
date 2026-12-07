'use client';

import { useEffect, useState } from 'react';

const CODE_ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** A short code for an error that has no server digest (it was thrown in the browser): `C-7F3A2C`. */
export function clientErrorCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `C-${Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')}`;
}

/**
 * The reference a person quotes when a page fails (as in apps/web): Next's `error.digest` when the
 * error came from the server, else a short random code. Logged to the console as
 * `[error-ref <code>]`, which the browser's error tracking picks up (`lib/error-tracking/error-tracking-client.ts`).
 */
export function useErrorReference(error: Error & { digest?: string }): string {
  const [code] = useState(() => error.digest || clientErrorCode());
  useEffect(() => {
    console.error(`[error-ref ${code}]`, error);
  }, [code, error]);
  return code;
}

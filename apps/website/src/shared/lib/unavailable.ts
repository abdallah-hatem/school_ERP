/*
 * "The ERP is unavailable", recognisable on both sides of the server / browser line. Next hands a
 * server error to the browser's error boundary with its message hidden and only its `digest` kept
 * — and keeps a digest the error already carries. So `ErpError` (`lib/erp.ts`) carries this one for
 * `ERP_UNAVAILABLE`, and the error pages (`app/[locale]/error.tsx`, `app/global-error.tsx`) show
 * "careers unavailable" for it instead of "something went wrong".
 */

export const ERP_UNAVAILABLE_DIGEST = 'ERP_UNAVAILABLE';

/** The digest an unavailable ERP's error carries: `ERP_UNAVAILABLE;<reason>`. */
export function erpUnavailableDigest(reason: string): string {
  return `${ERP_UNAVAILABLE_DIGEST};${reason}`;
}

/** Whether an error that reached an error boundary is the ERP being unavailable. */
export function isErpUnavailableDigest(digest: string | undefined): boolean {
  return typeof digest === 'string' && digest.split(';')[0] === ERP_UNAVAILABLE_DIGEST;
}

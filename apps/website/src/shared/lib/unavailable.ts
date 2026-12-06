/*
 * "The ERP is unavailable", recognisable on both sides of the server / browser line. Next hands a
 * server error to the browser's error boundary with its message hidden and only its `digest` kept
 * — and keeps a digest the error already carries. So `ErpError` (`lib/erp/erp.ts`) carries this one for
 * `ERP_UNAVAILABLE` (the code alone: the reason stays in the server's logs), and the error pages
 * (`app/[locale]/error.tsx`, `app/global-error.tsx`) show "careers unavailable" for it instead of
 * "something went wrong".
 */

/** The digest an unavailable ERP's error carries to the browser. */
export const ERP_UNAVAILABLE_DIGEST = 'ERP_UNAVAILABLE';

/** Whether an error that reached an error boundary is the ERP being unavailable (`ERP_UNAVAILABLE`, or `ERP_UNAVAILABLE;…`). */
export function isErpUnavailableDigest(digest: string | undefined): boolean {
  return typeof digest === 'string' && digest.split(';')[0] === ERP_UNAVAILABLE_DIGEST;
}

/**
 * The request header the proxy sets to the page's language (`src/proxy.ts`), for the renders that
 * get no params — the not-found page. Set only by the proxy: a browser's own value is replaced.
 */
export const LOCALE_HEADER = 'x-site-locale';

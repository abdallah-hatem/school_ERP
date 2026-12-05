import arErrors from '@school-erp/shared/locales/ar/errors.json';
import enErrors from '@school-erp/shared/locales/en/errors.json';

/**
 * The few messages the transport shows when the API sent none (it was unreachable, or answered
 * without a message), from the locale files: the transport runs where `t()` isn't available (on the
 * server, before any provider). `lang` is the request's `Accept-Language` on the server; in the
 * browser it defaults to the page's language.
 */
export type FallbackKey = 'INTERNAL_ERROR' | 'INVALID_REFRESH_TOKEN' | 'NETWORK_ERROR';

export function fallbackText(key: FallbackKey, lang?: string | null): string {
  const language = lang ?? (typeof document !== 'undefined' ? document.documentElement.lang : 'en');
  return (language.startsWith('ar') ? arErrors : enErrors)[key];
}

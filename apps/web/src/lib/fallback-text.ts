import arErrors from '@school-erp/shared/locales/ar/errors.json';
import arUi from '@school-erp/shared/locales/ar/ui.json';
import enErrors from '@school-erp/shared/locales/en/errors.json';
import enUi from '@school-erp/shared/locales/en/ui.json';

/**
 * The few messages the transport shows when the API sent none (it was unreachable, or answered
 * without a message), from the locale files: the transport runs where `t()` isn't available (on the
 * server, before any provider). `lang` is the request's `Accept-Language` on the server; in the
 * browser it defaults to the page's language.
 */
export type FallbackKey = 'INTERNAL_ERROR' | 'INVALID_REFRESH_TOKEN' | 'NETWORK_ERROR';

export function fallbackText(key: FallbackKey, lang?: string | null): string {
  const language = lang ?? (typeof document !== 'undefined' ? document.documentElement.lang : 'en');
  const ar = language.startsWith('ar');
  // Not an API error code (errors.json holds only those): the client's own text.
  if (key === 'NETWORK_ERROR') return (ar ? arUi : enUi).toast.networkError;
  return (ar ? arErrors : enErrors)[key];
}

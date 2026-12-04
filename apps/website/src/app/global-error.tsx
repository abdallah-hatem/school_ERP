'use client';

import { usePathname } from 'next/navigation';
import { COLOR_TOKENS as C } from '@/shared/design/tokens';
import { careersTranslator } from '@/modules/careers/status-pages';
import { shellTranslator } from '@/shared/i18n';
import { useErrorReference } from '@/shared/lib/error-reference';
import { isErpUnavailableDigest } from '@/shared/lib/unavailable';

/*
 * The root layout itself failed, so nothing of it can be trusted: no layout, no app CSS, no web
 * fonts. System fonts and one inline style block (allowed by `style-src 'unsafe-inline'`), colours
 * from the A1 tokens. The language comes from the address. Never indexed. The ERP being unavailable
 * no longer reaches here (the proxy answers 503, the layout turns neutral), but should it, the page
 * says "careers unavailable" and shows no reference code.
 */
const PAGE_CSS = `
html,body{margin:0;min-height:100%}
body{display:flex;min-height:100dvh;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;
  background:${C.background};color:${C.foreground};font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Arabic",Tahoma,sans-serif;line-height:1.5}
.ge{max-width:440px;width:100%;text-align:center;border-top:3px solid ${C.accent};background:${C.card};padding:32px 24px;border-radius:6px}
.ge h1{margin:0 0 8px;font-size:26px;line-height:1.2;font-weight:600}
.ge p{margin:0;color:${C['muted-foreground']};font-size:15px}
.ge button{margin-top:18px;font:inherit;font-weight:600;background:${C.accent};color:${C['accent-foreground']};border:0;border-radius:4px;padding:12px 22px;min-height:46px;cursor:pointer}
.ge button:hover{background:${C['accent-hover']}}
.ge small{display:block;color:${C['muted-foreground']};font-size:12.5px;margin-top:14px}
.ge code{font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:700;direction:ltr;unicode-bidi:isolate}
`;

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  const pathname = usePathname() ?? '';
  const locale = pathname.split('/')[1] === 'ar' ? 'ar' : 'en';
  const t = shellTranslator(locale);
  const code = useErrorReference(error);
  const unavailable = isErpUnavailableDigest(error.digest);
  const careers = careersTranslator(locale);
  const title = unavailable ? careers('careers.unavailable.title') : t('error.title');
  return (
    <html lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <head>
        <title>{title}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <style>{PAGE_CSS}</style>
      </head>
      <body>
        <main className="ge" data-testid="global-error">
          <h1>{title}</h1>
          <p>{unavailable ? careers('careers.unavailable.body') : t('error.body')}</p>
          <button type="button" onClick={() => window.location.reload()}>
            {t('error.retry')}
          </button>
          {unavailable ? null : (
            <small>
              {`${t('error.code')}: `}
              <code>{code}</code>
            </small>
          )}
        </main>
      </body>
    </html>
  );
}

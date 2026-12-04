import type { ReactNode } from 'react';

/**
 * A calm message page inside the site's header and footer (not found, job gone, careers
 * unavailable, too many attempts, something went wrong): a navy band with the heading, then a card
 * with the words and one action. Never indexed: it carries its own `noindex` (React puts the tag in
 * the head), so even a status page a crawler is shown with a 200 stays out of search results.
 */
export function StatusPage({
  eyebrow,
  title,
  body,
  action,
  testId,
}: {
  eyebrow?: string;
  title: string;
  body: string;
  action?: ReactNode;
  testId: string;
}) {
  return (
    <>
      <meta name="robots" content="noindex" />
      <section className="site-band">
        <div className="site-wrap relative pt-12 pb-20 max-md:pt-8 max-md:pb-16">
          {eyebrow ? <p className="site-eyebrow relative m-0 text-[15px]">{eyebrow}</p> : null}
          <h1 className="relative mt-4 mb-0 font-display text-[clamp(32px,4vw,48px)] leading-[1.1] font-medium text-on-primary rtl:leading-[1.35] rtl:font-bold">
            {title}
          </h1>
        </div>
      </section>
      <main id="main" tabIndex={-1} data-testid={testId} className="site-wrap -mt-8 pb-16 outline-none">
        <div className="relative rounded-md bg-card px-6 py-10 shadow-card max-md:px-5">
          <p className="m-0 max-w-[56ch] text-foreground">{body}</p>
          {action ? <div className="mt-6">{action}</div> : null}
        </div>
      </main>
    </>
  );
}

/** A1's primary button: burgundy, 4px corners. */
export const PRIMARY_BUTTON =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-sm bg-accent px-[22px] py-3 font-semibold text-accent-foreground no-underline hover:bg-accent-hover';

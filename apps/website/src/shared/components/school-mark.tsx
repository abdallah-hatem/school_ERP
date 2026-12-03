/*
 * The line-drawn shield of design A1, shown where the school has no logo of its own (the ERP's
 * logo replaces it from T16). Decorative: the school's name always sits next to it.
 */

/** The small shield beside the school's name in the header. */
export function SchoolMark({ className }: { className?: string }) {
  return (
    <svg width="34" height="38" viewBox="0 0 34 38" aria-hidden="true" focusable="false" className={className}>
      <path d="M17 1 31 5.5V18c0 8.5-5.6 14.6-14 18.5C8.6 32.6 3 26.5 3 18V5.5Z" className="fill-primary" />
      <path d="M17 4.6 28 8.2V18c0 6.8-4.4 11.8-11 15.2C10.4 29.8 6 24.8 6 18V8.2Z" fill="none" strokeWidth=".9" className="stroke-gold" />
      <path d="M17 10c2.6 3.4 4.2 5.6 4.2 8.4a4.2 4.2 0 0 1-8.4 0c0-2.8 1.6-5 4.2-8.4Z" className="fill-gold" />
      <path d="M11 26.5c2.2-1 4-1 6 .4 2-1.4 3.8-1.4 6-.4" fill="none" strokeWidth="1.1" className="stroke-on-primary" />
    </svg>
  );
}

/** The large crest on a navy band (gold lines on navy). */
export function BandCrest({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 270" aria-hidden="true" focusable="false" fill="none" className={className}>
      <path d="M120 18 202 42v88c0 54-34 92-82 114-48-22-82-60-82-114V42Z" stroke="currentColor" strokeWidth="2" />
      <path d="M120 29 192 50v80c0 48-30 82-72 102-42-20-72-54-72-102V50Z" stroke="currentColor" strokeWidth=".9" />
      <path d="M48 124h144" stroke="currentColor" strokeWidth=".9" />
      <path d="M120 64c9 12 16 20 16 32a16 16 0 0 1-32 0c0-12 7-20 16-32Z" stroke="currentColor" strokeWidth="1.5" />
      <path d="M120 82c4 6 7 9.5 7 14a7 7 0 0 1-14 0c0-4.5 3-8 7-14Z" fill="currentColor" />
      <path d="M106 114h28M110 120h20" stroke="currentColor" strokeWidth="1.2" />
      <path d="M64 152c17-8 39-8 54 3v40c-15-10-37-10-54-2Z" stroke="currentColor" strokeWidth="1.5" />
      <path d="M176 152c-17-8-39-8-54 3v40c15-10 37-10 54-2Z" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M72 164c12-4 26-4 38 1M72 173c12-4 26-4 38 1M72 182c12-4 26-4 38 1M168 164c-12-4-26-4-38 1M168 173c-12-4-26-4-38 1M168 182c-12-4-26-4-38 1"
        stroke="currentColor"
        strokeWidth=".8"
        opacity=".8"
      />
      <path d="M120 155v42" stroke="currentColor" strokeWidth="1" />
      <path d="M120 0l2.2 5.8L128 8l-5.8 2.2L120 16l-2.2-5.8L112 8l5.8-2.2Z" fill="currentColor" />
      <path d="M82 256h76" stroke="currentColor" strokeWidth="1" />
      <path d="M96 263h48" stroke="currentColor" strokeWidth=".8" />
    </svg>
  );
}

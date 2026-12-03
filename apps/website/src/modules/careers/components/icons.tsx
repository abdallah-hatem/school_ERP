/*
 * Design A1's stroke icons (24px grid, currentColor), decorative only. The arrows point the reading
 * way: mirrored in Arabic (`rtl:-scale-x-100`).
 */

const STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

export function ArrowIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      {...STROKE}
      className={`size-[1.2em] shrink-0 rtl:-scale-x-100 ${className}`}
    >
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export function BackIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      {...STROKE}
      className={`size-[1.2em] shrink-0 rtl:-scale-x-100 ${className}`}
    >
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </svg>
  );
}

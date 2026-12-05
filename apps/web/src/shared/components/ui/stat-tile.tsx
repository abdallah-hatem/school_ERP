import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/utils';
import type { AppIcon } from './icons';
import { Skeleton, SkeletonProse, SkeletonText } from './skeleton';

/*
 * A headline figure with its label. `feature` is the one teal tile per screen that carries the
 * answer (net to pay, headcount) — sunflower appears only there.
 */
const tones = {
  primary: { tile: 'bg-linear-to-b from-primary/7 to-card to-60%', icon: 'bg-primary-soft text-primary' },
  info: { tile: 'bg-linear-to-b from-info/7 to-card to-60%', icon: 'bg-info-soft text-info' },
  warning: { tile: 'bg-linear-to-b from-warning/7 to-card to-60%', icon: 'bg-warning-soft text-warning-ink' },
  danger: { tile: 'bg-linear-to-b from-destructive/7 to-card to-60%', icon: 'bg-destructive-soft text-destructive-ink' },
  feature: { tile: 'bg-primary text-primary-foreground', icon: 'bg-primary-foreground/15 text-primary-foreground' },
} as const;
export type StatTone = keyof typeof tones;

const VALUE_TEXT = 'tabular text-xl font-extrabold tracking-tight @min-[13rem]/tile:text-[clamp(1.5rem,2.4vw,2rem)]';

export function StatTile({
  label,
  value,
  unit,
  sub,
  icon: Icon,
  tone = 'primary',
  loading = false,
  placeholder,
  href,
  onSelect,
  pressed,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  /** Small label before the figure, e.g. the currency. */
  unit?: ReactNode;
  sub?: ReactNode;
  icon?: AppIcon;
  tone?: StatTone;
  loading?: boolean;
  /**
   * While loading: a typical figure, laid out invisibly with the unit under the bar, so a narrow
   * tile wraps the figure onto a second line just as the loaded one does.
   */
  placeholder?: ReactNode;
  /** The whole tile links to the screen behind the figure (e.g. the filtered list). */
  href?: string;
  /**
   * The whole tile is a toggle button that filters the list it sits above (the contract renewals'
   * tiles): `pressed` while its filter is on, drawn with a ring.
   */
  onSelect?: () => void;
  pressed?: boolean;
  className?: string;
}) {
  assertOneFactPerLine(sub);
  const feature = tone === 'feature';
  const classes = cn(
    // A size container, so the figure shrinks in a half-width phone tile instead of overflowing.
    '@container/tile relative isolate flex min-w-0 flex-col gap-3 overflow-hidden rounded-2xl bg-card px-5 pt-4.5 pb-5 shadow-card',
    tones[tone].tile,
    pressed && 'ring-2 ring-primary ring-inset',
    (href || onSelect) &&
      'cursor-pointer text-start transition-shadow duration-150 ease-snappy hover:shadow-raised focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring/55',
    className,
  );
  const body = (
    <>
      {feature ? (
        <>
          {/*
            The sunflower cap sits in the top corner, above the label row: its lowest point is 28px
            down, and the label keeps clear of it (`pe-10`), so a label never runs under it — the
            old -top-16 circle reached 80px down, over "Active employees" on desktop.
          */}
          <span aria-hidden="true" className="absolute -end-12 -top-29 -z-10 size-36 rounded-full bg-accent/85" />
          <span aria-hidden="true" className="absolute start-[30%] -bottom-16 -z-10 size-44 rounded-full bg-primary-foreground/8" />
        </>
      ) : null}
      <div className="flex items-center gap-3">
        {Icon ? (
          <span className={cn('grid size-10 shrink-0 place-items-center rounded-lg', tones[tone].icon)}>
            <Icon className="size-6" />
          </span>
        ) : null}
        <span className={cn('text-sm font-semibold', feature ? 'pe-10 text-primary-foreground/80' : 'text-muted-foreground')}>
          {label}
        </span>
      </div>
      {loading ? (
        // The figure's own line box (an invisible figure) with the bar over it: same height as loaded.
        <div aria-hidden="true" dir="ltr" className="relative flex flex-wrap items-baseline gap-1.5 leading-none rtl:justify-end">
          {placeholder !== undefined && unit ? <span className="invisible text-sm font-bold">{unit}</span> : null}
          <span className={cn(VALUE_TEXT, 'invisible')}>{placeholder ?? '0'}</span>
          <Skeleton className={cn('absolute inset-y-0 start-0 w-32', feature && 'bg-primary-foreground/20')} />
        </div>
      ) : (
        // Unit left of the figure in both languages, like <Money>; aligned to the reading start.
        <div dir="ltr" className="flex flex-wrap items-baseline gap-1.5 leading-none rtl:justify-end">
          {unit ? (
            <span className={cn('text-sm font-bold', feature ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
              {unit}
            </span>
          ) : null}
          <span className={VALUE_TEXT}>{value}</span>
        </div>
      )}
      {sub ? (
        <div className={cn('-mt-1 text-xs leading-snug', feature ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
          {sub}
        </div>
      ) : null}
    </>
  );
  if (onSelect) {
    return (
      <button type="button" data-skeleton-block="tile" aria-pressed={pressed ?? false} onClick={onSelect} disabled={loading} className={cn(classes, 'disabled:cursor-progress')}>
        {body}
      </button>
    );
  }
  return href ? (
    <Link href={href} data-skeleton-block="tile" className={classes}>
      {body}
    </Link>
  ) : (
    <div data-skeleton-block="tile" className={classes}>
      {body}
    </div>
  );
}

/**
 * A tile's `sub` while it loads: `lines` bars, plus extra bars up to `narrowLines` in a narrow tile
 * (a half-width phone tile, where the loaded text wraps onto more lines).
 */
export function StatTileSubSkeleton({
  lines = 1,
  narrowLines = lines,
  gapped = false,
  feature = false,
}: {
  lines?: number;
  narrowLines?: number;
  /** The loaded sub is a wrapped list with `gap-y-1` (e.g. headcount by stage). */
  gapped?: boolean;
  feature?: boolean;
}) {
  return (
    <span className={cn('flex flex-col', gapped && 'gap-y-1')}>
      {Array.from({ length: Math.max(lines, narrowLines) }, (_, i) => (
        <SkeletonText
          key={i}
          width={i === 0 ? 'w-40' : 'w-28'}
          barClassName={feature ? 'bg-primary-foreground/20' : undefined}
          className={i >= lines ? '@min-[14rem]/tile:hidden' : undefined}
        />
      ))}
    </span>
  );
}

/** Facts joined into one line ("Penalties EGP 10 · Lateness EGP 5"): a tile lists them as `TileFacts`. */
export const JOINED_FACTS = /\s·\s|[;؛]\s/;

/**
 * A tile's sub line is one fact; several are `TileFacts`, one bullet each (owner, review of #335).
 * Throws outside production when a plain-text sub joins facts with "·" or ";", so a new tile can't
 * slip back into a joined line.
 */
export function assertOneFactPerLine(sub: ReactNode): void {
  if (process.env.NODE_ENV === 'production') return;
  if (typeof sub === 'string' && JOINED_FACTS.test(sub)) {
    throw new Error(`StatTile: "${sub}" joins several facts; list them with <TileFacts> (one bullet each).`);
  }
}

/** One fact under a tile's figure: a sentence ("38 ready"), or a label and its amount. */
export type TileFact = string | { label: string; value: string };

/**
 * Several facts under a tile's figure, one bullet each (e.g. penalties, lateness and adjustments
 * under "Deductions"). A `{ label, value }` fact keeps its amount whole: in a narrow tile (a phone's
 * half-width one) the amount takes its own line under the label, so the fact is two lines there and
 * one in a wide tile, whatever its digits — which keeps the loading shape (`loading`: each part
 * drawn as bars of its own typical text) as tall as the loaded tile. `feature` lightens the bars on
 * the teal tile.
 */
export function TileFacts({ facts, loading = false, feature = false }: { facts: TileFact[]; loading?: boolean; feature?: boolean }) {
  const text = (part: string) =>
    loading ? <SkeletonProse className={feature ? 'bg-primary-foreground/20' : undefined}>{part}</SkeletonProse> : part;
  return (
    <ul data-tile-facts="" className="flex flex-col gap-0.5">
      {facts.map((fact, i) => (
        <li key={i} className="flex gap-1.5">
          <span aria-hidden="true">•</span>
          {typeof fact === 'string' ? (
            <span className="min-w-0">{text(fact)}</span>
          ) : (
            <span className="min-w-0">
              {text(fact.label)}{' '}
              <span className="whitespace-nowrap @max-[14rem]/tile:block">{text(fact.value)}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

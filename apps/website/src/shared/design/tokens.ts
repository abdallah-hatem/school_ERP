/*
 * The website's design tokens — option A1 "Refined institutional" (owner, 2026-12-03;
 * design/mockups/careers-a1-institutional.html): navy, warm off-white paper, a burgundy accent and
 * fine gold lines. **Its own tokens, not the ERP's Campus palette**, and **light only** (CLAUDE.md:
 * no dark tokens, no theme toggle).
 *
 * `src/app/globals.css` defines each as a CSS variable (`--<name>`) and maps it into Tailwind
 * (`bg-<name>`, `text-<name>`, `border-<name>`); `tokens.test.ts` keeps the two in step and checks
 * the text pairs against WCAG AA. Components use only these names, never raw colours (lint).
 */

export const COLOR_TOKENS = {
  /** The warm paper behind every page. */
  background: '#f6f3ec',
  foreground: '#18233a',
  card: '#ffffff',
  /** A quieter surface inside a card (hover rows, fields). */
  'surface-2': '#faf8f3',
  /** Hairlines between rows and around cards. */
  line: '#e4ded1',
  'muted-foreground': '#5e6678',
  /** Navy: the header bands, the footer, the crest's shield. */
  primary: '#1b2a47',
  'primary-deep': '#121d33',
  'primary-soft': '#e9ecf2',
  /** Text on navy. */
  'on-primary': '#ffffff',
  'on-primary-muted': '#d5dae4',
  'footer-foreground': '#aeb6c6',
  /** Burgundy: the one call to action, the "closing soon" date, the rule under a band. */
  accent: '#8e2c3a',
  'accent-hover': '#74222f',
  'accent-foreground': '#ffffff',
  'accent-soft': '#f6e9ea',
  /** Fine gold lines: the eyebrow (text and rule) on navy, bullets, the crest. Never text on paper. */
  gold: '#c2a26b',
  'input-border': '#cdc6b6',
  danger: '#b3261e',
  'danger-soft': '#fbeae8',
} as const;

export type ColorToken = keyof typeof COLOR_TOKENS;

/**
 * Text / background pairs the pages use, each with the WCAG contrast it must reach: 4.5 for body
 * text — the gold eyebrow on navy included (15px) — and 3 only for large display text.
 */
export const CONTRAST_PAIRS: ReadonlyArray<{ text: ColorToken; on: ColorToken; min: number }> = [
  { text: 'foreground', on: 'background', min: 4.5 },
  { text: 'foreground', on: 'card', min: 4.5 },
  { text: 'muted-foreground', on: 'background', min: 4.5 },
  { text: 'muted-foreground', on: 'card', min: 4.5 },
  { text: 'muted-foreground', on: 'surface-2', min: 4.5 },
  { text: 'on-primary', on: 'primary', min: 4.5 },
  { text: 'on-primary-muted', on: 'primary', min: 4.5 },
  { text: 'gold', on: 'primary', min: 4.5 },
  { text: 'footer-foreground', on: 'primary-deep', min: 4.5 },
  { text: 'on-primary', on: 'primary-deep', min: 4.5 },
  { text: 'accent-foreground', on: 'accent', min: 4.5 },
  { text: 'accent-foreground', on: 'accent-hover', min: 4.5 },
  { text: 'accent', on: 'card', min: 4.5 },
  { text: 'primary', on: 'primary-soft', min: 4.5 },
  { text: 'danger', on: 'danger-soft', min: 4.5 },
];

/** Corner radii: A1 is square-ish — 4px controls, 6px cards. */
export const RADIUS_TOKENS = {
  sm: '4px',
  md: '6px',
} as const;

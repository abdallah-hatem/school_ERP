import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COLOR_TOKENS, CONTRAST_PAIRS, RADIUS_TOKENS } from '@/shared/design/tokens';

/*
 * The A1 token setup (design/mockups/careers-a1-institutional.html): globals.css defines exactly the
 * tokens of tokens.ts with the same values and maps each into Tailwind; light only; every text pair
 * the pages use passes WCAG AA; the four A1 faces are wired.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(join(SRC, 'app/globals.css'), 'utf8');

/** The declarations of the first block opened by `selector {`. */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} block`).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe('A1 design tokens', () => {
  const root = block(':root');
  const theme = block('@theme inline');

  it('globals.css defines every colour token with its value from tokens.ts, and no other colour', () => {
    const colours = Object.fromEntries(Object.entries(root).filter(([, v]) => v.startsWith('#')));
    expect(colours).toEqual(Object.fromEntries(Object.entries(COLOR_TOKENS).map(([k, v]) => [`--${k}`, v])));
  });

  it('each colour token is a Tailwind colour (bg-*, text-*, border-*) through its variable', () => {
    for (const name of Object.keys(COLOR_TOKENS)) expect(theme[`--color-${name}`], name).toBe(`var(--${name})`);
    // Only our tokens: no Tailwind colour is mapped to anything else.
    const mapped = Object.keys(theme).filter((k) => k.startsWith('--color-'));
    expect(mapped.sort()).toEqual(Object.keys(COLOR_TOKENS).map((k) => `--color-${k}`).sort());
  });

  it('the radii are A1’s', () => {
    expect(theme['--radius-sm']).toBe(RADIUS_TOKENS.sm);
    expect(theme['--radius-md']).toBe(RADIUS_TOKENS.md);
  });

  it('light only: no dark tokens, no colour-scheme switch', () => {
    expect(css).not.toMatch(/prefers-color-scheme\s*:\s*dark/);
    expect(css).not.toMatch(/\.dark\b|\[data-theme/);
    expect([...css.matchAll(/color-scheme:\s*(\w+)/g)].map((m) => m[1])).toEqual(['light']);
  });

  it.each(CONTRAST_PAIRS)('$text on $on reaches $min:1 (WCAG AA)', ({ text, on, min }) => {
    expect(contrast(COLOR_TOKENS[text], COLOR_TOKENS[on])).toBeGreaterThanOrEqual(min);
  });

  it('the four A1 faces: Public Sans + Spectral (English), Noto Sans Arabic + Amiri (Arabic)', () => {
    for (const v of ['--font-public-sans', '--font-spectral', '--font-noto-arabic', '--font-amiri']) expect(css).toContain(`var(${v})`);
    // next/font can't run outside a Next build, so the font file is read as text.
    const fonts = readFileSync(join(SRC, 'shared/design/fonts.ts'), 'utf8');
    for (const face of ['Public_Sans(', 'Spectral(', 'Noto_Sans_Arabic(', 'Amiri(']) expect(fonts).toContain(face);
    for (const v of ['--font-public-sans', '--font-spectral', '--font-noto-arabic', '--font-amiri']) expect(fonts).toContain(`variable: '${v}'`);
    // Arabic pages put the Arabic faces first.
    const ar = block(':root:lang(ar)');
    expect(ar['--font-body']).toMatch(/^var\(--font-noto-arabic\)/);
    expect(ar['--font-heading']).toMatch(/^var\(--font-amiri\)/);
  });
});

import { Amiri, Noto_Sans_Arabic, Public_Sans, Spectral } from 'next/font/google';

/*
 * A1's faces, self-hosted through next/font (served from this origin: `font-src 'self'`, no Google
 * request from the browser). Public Sans + Spectral for English, Noto Sans Arabic + Amiri for Arabic;
 * globals.css picks the order per language. The Latin faces get `adjustFontFallback: false` plus an
 * explicit Arabic fallback — otherwise next/font's generated Arial fallback claims Arabic glyphs and
 * the Arabic face never loads (same as apps/web).
 */
export const bodyFont = Public_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-public-sans',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['Noto Sans Arabic', 'system-ui', 'sans-serif'],
});

export const displayFont = Spectral({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-spectral',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['Amiri', 'Georgia', 'serif'],
});

export const arabicBodyFont = Noto_Sans_Arabic({
  subsets: ['arabic'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-noto-arabic',
  display: 'swap',
});

export const arabicDisplayFont = Amiri({
  subsets: ['arabic'],
  weight: ['400', '700'],
  variable: '--font-amiri',
  display: 'swap',
});

export const fontVariables = [bodyFont.variable, displayFont.variable, arabicBodyFont.variable, arabicDisplayFont.variable].join(' ');

import ar from './messages/ar.json';
import en from './messages/en.json';
import type { Locale } from './config';
import { createTranslator, type MessageTree, type Translate } from './translate';

export * from './config';
export * from './translate';

/** The shell's words (header, footer, language switch, error pages) — `site`, `language`, `footer`, … */
export const SHELL_MESSAGES: Record<Locale, MessageTree> = { en, ar };

export function shellTranslator(locale: Locale): Translate {
  return createTranslator(SHELL_MESSAGES[locale], locale);
}

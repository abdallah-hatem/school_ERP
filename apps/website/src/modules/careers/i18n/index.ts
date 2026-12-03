import { createTranslator, type Locale, type MessageTree, type Translate } from '@/shared/i18n';
import ar from './ar.json';
import en from './en.json';

/** The careers module's words (`careers.*`); identical keys in `en` and `ar` (i18n.test.ts). */
export const CAREERS_MESSAGES: Record<Locale, MessageTree> = { en, ar };

export function careersTranslator(locale: Locale): Translate {
  return createTranslator(CAREERS_MESSAGES[locale], locale);
}

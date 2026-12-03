import type { Locale } from './config';

/*
 * Messages and the translator — the same shapes and rules as `apps/web` (`shared/lib/i18n.ts`):
 * nested keys, `{name}` values, and plural forms picked by the locale's plural rules (English `one`
 * / `other`; Arabic all six: `zero`, `one`, `two`, `few`, `many`, `other`). `en` and `ar` have
 * identical key sets (`i18n.test.ts`).
 */

/** A tree of translated strings, keyed by namespace at the top (`site`, `careers`…). */
export interface MessageTree {
  [key: string]: string | MessageTree;
}

export type TranslateValues = Record<string, string | number>;
export type Translate = (key: string, values?: TranslateValues) => string;

function node(tree: MessageTree, key: string): string | MessageTree | undefined {
  let current: string | MessageTree | undefined = tree;
  for (const part of key.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = current[part];
  }
  return current;
}

/** A message with plural forms: `{ one, other }` and, for Arabic, `zero`, `two`, `few`, `many`. */
function isPlural(value: string | MessageTree | undefined): value is MessageTree & { other: string } {
  return typeof value === 'object' && value !== null && typeof value.other === 'string';
}

const PLURAL_RULES: Record<Locale, Intl.PluralRules> = {
  en: new Intl.PluralRules('en'),
  ar: new Intl.PluralRules('ar'),
};

/**
 * `t('careers.openPositions', { count: 3 })`. A missing key renders the key itself, so a gap is
 * visible on screen instead of silently blank.
 */
export function createTranslator(messages: MessageTree, locale: Locale): Translate {
  return (key, values) => {
    const found = node(messages, key);
    let template = key;
    if (typeof found === 'string') template = found;
    else if (isPlural(found)) {
      const count = typeof values?.count === 'number' ? values.count : Number(values?.count);
      const chosen = Number.isFinite(count) ? found[PLURAL_RULES[locale].select(count)] : undefined;
      template = typeof chosen === 'string' ? chosen : found.other;
    }
    if (!values) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
  };
}

/** Deep merge: the shell's namespaces plus a module's. */
export function mergeMessages(base: MessageTree, extra: MessageTree): MessageTree {
  const out: MessageTree = { ...base };
  for (const [k, v] of Object.entries(extra)) {
    const prev = out[k];
    out[k] = typeof v === 'object' && typeof prev === 'object' ? mergeMessages(prev, v) : v;
  }
  return out;
}

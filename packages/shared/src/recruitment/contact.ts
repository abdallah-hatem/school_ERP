/*
 * How an applicant's email and phone are matched (spec → Duplicates; G-10): one application per job
 * per email and per phone, and "one's own application" by the linked employee's email or phone (G-3).
 * The values are stored as typed and, next to them, in these normal forms.
 */

/** Arabic-Indic (٠–٩) and Eastern Arabic-Indic (۰–۹) digits read as 0–9. */
function asciiDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf));
}

/**
 * Invisible direction and format marks a phone pasted from an Arabic page or a contact card carries:
 * U+200B–U+200F, U+202A–U+202E, U+2066–U+2069 — the set search drops (docs/ARCHITECTURE.md → Search).
 */
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;

/** E.164 allows at most 15 digits; fewer than 7 is no phone number anyone has. */
const DIGITS_MIN = 7;
const DIGITS_MAX = 15;

/**
 * The phone in its matching form, or null when it isn't a phone number. Spaces (any kind), dashes,
 * dots and brackets are dropped. Egyptian numbers become `+20…`: a leading `0` is replaced by `+20`
 * and a leading `0020` or `20` is read as `+20`, and a mobile typed without its 0 (10 digits starting
 * with 1) gets `+20` too, so `01001234567`, `1001234567`, `+20 100 123 4567` and `00201001234567`
 * are the same phone. Invisible direction marks are dropped first, and a trunk `0` kept after the
 * `20` (`+20 (0) 100…`, `+2001001234567`) is dropped once. Any other `+<country>` (or `00<country>`) number is kept as
 * `+` and its digits.
 */
export function normalizeApplicantPhone(raw: string): string | null {
  const compact = asciiDigits(raw).replace(INVISIBLE, '').replace(/[\s\-.()]/g, '');
  let digits: string;
  if (compact.startsWith('+')) digits = compact.slice(1);
  else if (compact.startsWith('00')) digits = compact.slice(2);
  else if (compact.startsWith('0')) digits = `20${compact.slice(1)}`;
  // An Egyptian mobile typed without its leading 0 (`1001234567`): 10 digits starting with 1.
  else if (/^1\d{9}$/.test(compact)) digits = `20${compact}`;
  else digits = compact;
  // The trunk 0 kept after an explicit country code (`+20 (0) 100…`, `+2001001234567`,
  // `00200100…`) is dropped once. Digits typed without `+` or `00` (`2001234567`) are left alone.
  const international = compact.startsWith('+') || compact.startsWith('00');
  if (international && digits.startsWith('200')) digits = `20${digits.slice(3)}`;
  if (!/^\d+$/.test(digits) || digits.length < DIGITS_MIN || digits.length > DIGITS_MAX) return null;
  return `+${digits}`;
}

/** The email in its matching form: trimmed and lower-cased. */
export function normalizeApplicantEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

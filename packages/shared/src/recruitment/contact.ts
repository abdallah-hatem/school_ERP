/*
 * How an applicant's email and phone are matched (spec → Duplicates; G-10): one application per job
 * per email and per phone, and "one's own application" by the linked employee's email or phone (G-3).
 * The values are stored as typed and, next to them, in these normal forms.
 */

/** Arabic-Indic (٠–٩) and Eastern Arabic-Indic (۰–۹) digits read as 0–9. */
function asciiDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf));
}

/** E.164 allows at most 15 digits; fewer than 7 is no phone number anyone has. */
const DIGITS_MIN = 7;
const DIGITS_MAX = 15;

/**
 * The phone in its matching form, or null when it isn't a phone number. Spaces (any kind), dashes,
 * dots and brackets are dropped. Egyptian numbers become `+20…`: a leading `0` is replaced by `+20`
 * and a leading `0020` or `20` is read as `+20`, and a mobile typed without its 0 (10 digits starting
 * with 1) gets `+20` too, so `01001234567`, `1001234567`, `+20 100 123 4567` and `00201001234567`
 * are the same phone. Any other `+<country>` (or `00<country>`) number is kept as
 * `+` and its digits.
 */
export function normalizeApplicantPhone(raw: string): string | null {
  const compact = asciiDigits(raw).replace(/[\s\-.()]/g, '');
  let digits: string;
  if (compact.startsWith('+')) digits = compact.slice(1);
  else if (compact.startsWith('00')) digits = compact.slice(2);
  else if (compact.startsWith('0')) digits = `20${compact.slice(1)}`;
  // An Egyptian mobile typed without its leading 0 (`1001234567`): 10 digits starting with 1.
  else if (/^1\d{9}$/.test(compact)) digits = `20${compact}`;
  else digits = compact;
  if (!/^\d+$/.test(digits) || digits.length < DIGITS_MIN || digits.length > DIGITS_MAX) return null;
  return `+${digits}`;
}

/** The email in its matching form: trimmed and lower-cased. */
export function normalizeApplicantEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

// Input-validation helpers used across the audit forms + login.
//
// Threat model note: this is a React Native app. <Text> is escape-by-default
// and supabase-js parameterises all queries, so client-side input does NOT
// open us up to SQL injection or in-app XSS. The reasons we still validate:
//
//   1. Format checks before hitting Supabase (catch bad emails locally).
//   2. Length caps so reps can't paste a 50 MB string into a Notes field.
//   3. Control-character strip so NUL/escape bytes don't poison a downstream
//      consumer (the dashboard, exports, logs).
//   4. Defence-in-depth for the dashboard: if a future Next.js view ever
//      renders raw HTML, capped + control-stripped text limits the blast
//      radius. The dashboard should still escape on render.

export const EMAIL_MAX = 254;
export const PASSWORD_MAX = 128;
export const NOTES_MAX = 5_000;
export const SHORT_TEXT_MAX = 200;
export const QUANTITY_MAX = 999_999;
export const QUANTITY_MAX_DIGITS = 6;

// Reasonable email pattern. Not RFC-perfect (intentionally) — anything
// containing whitespace, missing an @, or missing a dotted TLD is rejected.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > EMAIL_MAX) return false;
  return EMAIL_RE.test(trimmed);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase().slice(0, EMAIL_MAX);
}

/**
 * Strip ASCII control characters (NUL, BEL, vertical tab, etc.) and cap
 * length. Keeps \t (0x09), \n (0x0A), \r (0x0D) so multiline text stays
 * intact. Trims leading/trailing whitespace.
 */
export function sanitizeText(text: string | null | undefined, maxLen: number): string {
  if (!text) return '';
  // eslint-disable-next-line no-control-regex
  const cleaned = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  return cleaned.slice(0, maxLen).trim();
}

/** Keep only digits, cap to maxLen. Used by onChangeText on numeric fields. */
export function digitsOnly(text: string, maxLen = QUANTITY_MAX_DIGITS): string {
  return text.replace(/\D/g, '').slice(0, maxLen);
}

export function isValidQuantity(qty: string): boolean {
  if (!qty) return false;
  const n = Number(qty);
  return Number.isInteger(n) && n >= 0 && n <= QUANTITY_MAX;
}

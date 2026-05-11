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

// --- Date input helpers (expiry date field) ---
// Stored as Date in app state, sent to Supabase as YYYY-MM-DD.
// Displayed and typed as DD/MM/YYYY (en-ZA convention).

/** Format a Date as DD/MM/YYYY for display in the input field. */
export function formatDateDDMMYYYY(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/**
 * Live-format raw input as the user types: strip non-digits, insert "/"
 * separators after day and month. Caps at DDMMYYYY (8 digits, 10 chars).
 */
export function formatExpiryInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

function buildValidDate(y: number, mo: number, da: number): Date | null {
  if (y < 1900 || y > 2100) return null;
  if (mo < 1 || mo > 12) return null;
  if (da < 1 || da > 31) return null;
  const d = new Date(y, mo - 1, da);
  // Reject rollovers like Feb 30 → Mar 2.
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
  return d;
}

/**
 * Parse a typed expiry value. Accepts DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY,
 * DD/MM/YY (assumed 20YY), and ISO YYYY-MM-DD. Returns null if the value
 * is incomplete, malformed, or not a real calendar date.
 */
export function parseExpiryDate(s: string): Date | null {
  const trimmed = s.trim();
  if (!trimmed) return null;

  // ISO: YYYY-MM-DD
  let m = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return buildValidDate(+m[1], +m[2], +m[3]);

  // DD/MM/YYYY or DD/MM/YY (also accepts - or . as separator)
  m = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) {
    let y = +m[3];
    if (y < 100) y += 2000;
    return buildValidDate(y, +m[2], +m[1]);
  }

  // Bare digits: DDMMYYYY or DDMMYY (no separators yet)
  m = trimmed.match(/^(\d{2})(\d{2})(\d{2}|\d{4})$/);
  if (m) {
    let y = +m[3];
    if (y < 100) y += 2000;
    return buildValidDate(y, +m[2], +m[1]);
  }

  return null;
}

/** Format a Date as YYYY-MM-DD for storage / sending to Supabase. */
export function formatDateISO(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

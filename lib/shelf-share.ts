/**
 * Share-of-shelf arithmetic for the cigarette screen.
 *
 * A shelf is measured in facings. The rep states the shelf total, stages our
 * SKUs and competitor SKUs with their facings, and whatever is left over is
 * recorded as "other" so the parts always sum to the whole:
 *
 *   2.5 (ours) + 4.0 + 2.0 (competitor) + 1.5 (other) = 10.0 = 100%
 *
 * Kept as pure functions with no React or Supabase involvement so the maths can
 * be tested directly — this is the part where a quiet rounding error turns into
 * a wrong share-of-shelf figure in a client report.
 */

export type ShelfSide = 'ours' | 'competitor' | 'other';

export type ShelfRow = {
  id: string;
  side: Exclude<ShelfSide, 'other'>;
  brand: string;
  description: string;
  facings: number;
  productId?: string | null;
  competitorProductId?: string | null;
  scanned?: boolean;
};

export type ShelfSummary = {
  /** Facings the rep has actually staged. */
  captured: number;
  /** shelf_total - captured. Zero when balanced or over. */
  remaining: number;
  /** captured - shelf_total. Zero unless over-captured. */
  over: number;
  /** Over-captured: more facings staged than the shelf holds. Always an error. */
  isOver: boolean;
  /** Captured exactly matches the shelf total, so there is no "other" row. */
  isBalanced: boolean;
  oursFacings: number;
  competitorFacings: number;
  oursPct: number;
  competitorPct: number;
  otherPct: number;
};

/**
 * Round to 2dp. Facings are half-steps in practice, but 0.1 + 0.2 style drift
 * still accumulates over a dozen rows and would leave a shelf reading 9.999999
 * against a total of 10 — i.e. permanently "unbalanced" for no visible reason.
 */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Parse a facings input. Accepts "2.5", "2", ".5", and a comma decimal
 * separator, which is what a South African keyboard offers by default.
 * Returns null for anything not a finite, non-negative number.
 */
export function parseFacings(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;
  if (!/^\d*\.?\d*$/.test(cleaned)) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return null;
  return round2(n);
}

function pct(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return round2((part / whole) * 100);
}

export function summarise(rows: ShelfRow[], shelfTotal: number): ShelfSummary {
  const oursFacings = round2(
    rows.filter((r) => r.side === 'ours').reduce((s, r) => s + r.facings, 0),
  );
  const competitorFacings = round2(
    rows.filter((r) => r.side === 'competitor').reduce((s, r) => s + r.facings, 0),
  );
  const captured = round2(oursFacings + competitorFacings);

  const diff = round2(shelfTotal - captured);
  const remaining = diff > 0 ? diff : 0;
  const over = diff < 0 ? round2(-diff) : 0;

  return {
    captured,
    remaining,
    over,
    isOver: over > 0,
    isBalanced: diff === 0,
    oursFacings,
    competitorFacings,
    oursPct: pct(oursFacings, shelfTotal),
    competitorPct: pct(competitorFacings, shelfTotal),
    otherPct: pct(remaining, shelfTotal),
  };
}

/** Percentage of the shelf a single row represents. */
export function rowPct(row: ShelfRow, shelfTotal: number): number {
  return pct(row.facings, shelfTotal);
}

/**
 * The rows to persist: everything staged, plus an "other" row for the
 * remainder. The remainder is real information — it is the slice of shelf held
 * by brands the rep did not itemise — so it is recorded rather than treated as
 * an error. Over-capture is a different matter and is blocked in the UI.
 */
export function buildPersistRows(
  rows: ShelfRow[],
  shelfTotal: number,
): Array<{
  side: ShelfSide;
  brand: string | null;
  article_description: string | null;
  facings: number;
  product_id: string | null;
  competitor_product_id: string | null;
  scanned: boolean;
}> {
  const out = rows.map((r) => ({
    side: r.side as ShelfSide,
    brand: r.brand || null,
    article_description: r.description || null,
    facings: r.facings,
    product_id: r.productId ?? null,
    competitor_product_id: r.competitorProductId ?? null,
    scanned: !!r.scanned,
  }));

  const { remaining } = summarise(rows, shelfTotal);
  if (remaining > 0) {
    out.push({
      side: 'other',
      brand: null,
      article_description: null,
      facings: remaining,
      product_id: null,
      competitor_product_id: null,
      scanned: false,
    });
  }
  return out;
}

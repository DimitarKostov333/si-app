import type { Product } from './products';

/**
 * Which capture screen a product belongs to.
 *
 * Cigarettes and general stock both write to `stock_on_hand`, so the only thing
 * stopping a rep staging the same carton twice is that each SKU appears on
 * exactly one screen. That makes these two predicates a partition, not a pair
 * of independent filters — `isGeneralStock` is defined as the negation of
 * `isCigarette` so the two can never drift into overlapping (double-counted
 * stock) or leaving a gap (a SKU with no screen at all).
 *
 * Add a third filtered screen and this file is where the split has to be
 * re-derived; don't hand-write a new predicate alongside these.
 */

/** `products.type` value for cigarette SKUs. 14 of them as of 2026-07. */
export const CIGARETTE_TYPE = 'CIGARETTES';

/** Captured on /cigarettes. */
export function isCigarette(p: Product): boolean {
  return p.type === CIGARETTE_TYPE;
}

/** Captured on /stock-on-hand — everything that isn't a cigarette. */
export function isGeneralStock(p: Product): boolean {
  return !isCigarette(p);
}

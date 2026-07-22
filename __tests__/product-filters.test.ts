import { isCigarette, isGeneralStock, CIGARETTE_TYPE } from '../lib/product-filters';
import type { Product } from '../lib/products';

const product = (over: Partial<Product>): Product => ({
  id: 'id',
  vendor_account: '',
  brand: 'BRAND',
  pnp_article_no: '',
  supplier_product_code: '',
  type: 'SNACK',
  article_description: 'thing',
  measure: 'EACH',
  pack_size: 1,
  source_sheet: 'X',
  ...over,
});

// Mirrors the real catalogue: the type values actually present in products.
const CATALOGUE: Product[] = [
  product({ id: '1', type: CIGARETTE_TYPE, brand: 'BILLIONAIRE', article_description: "BILLIONAIRE BLACK 20'S" }),
  product({ id: '2', type: CIGARETTE_TYPE, brand: 'BILLIONAIRE', article_description: "BILLIONAIRE PEARL 20'S" }),
  product({ id: '3', type: 'JELLY/LOLLY' }),
  product({ id: '4', type: 'SNACK' }),
  product({ id: '5', type: 'HAIR ACCESSORIES' }),
  product({ id: '6', type: 'BODY WASH' }),
];

describe('product filters', () => {
  test('cigarettes screen offers only cigarette SKUs', () => {
    const visible = CATALOGUE.filter(isCigarette);
    expect(visible.map((p) => p.id)).toEqual(['1', '2']);
    expect(visible.every((p) => p.type === CIGARETTE_TYPE)).toBe(true);
  });

  test('stock screen offers everything except cigarettes', () => {
    const visible = CATALOGUE.filter(isGeneralStock);
    expect(visible.map((p) => p.id)).toEqual(['3', '4', '5', '6']);
    expect(visible.some(isCigarette)).toBe(false);
  });

  test('every product lands on exactly one screen', () => {
    // The invariant that keeps stock from being double-counted: both screens
    // write to stock_on_hand, so an overlap means the same carton can be
    // staged twice and a gap means a SKU is uncapturable.
    for (const p of CATALOGUE) {
      const screens = [isCigarette(p), isGeneralStock(p)].filter(Boolean).length;
      expect(screens).toBe(1);
    }
  });

  test('an unrecognised or missing type falls through to general stock', () => {
    // Products with a null/empty type exist in the catalogue. They must remain
    // capturable rather than disappearing from both screens.
    const odd = [
      product({ id: 'n', type: null as any }),
      product({ id: 'e', type: '' }),
      product({ id: 'u', type: 'SOMETHING NEW' }),
    ];
    for (const p of odd) {
      expect(isGeneralStock(p)).toBe(true);
      expect(isCigarette(p)).toBe(false);
    }
  });

  test('the match is exact, not a substring', () => {
    // Guards against a future type like "E-CIGARETTES" being silently swept
    // onto the cigarette screen.
    expect(isCigarette(product({ type: 'E-CIGARETTES' }))).toBe(false);
    expect(isCigarette(product({ type: 'cigarettes' }))).toBe(false);
    expect(isGeneralStock(product({ type: 'E-CIGARETTES' }))).toBe(true);
  });
});

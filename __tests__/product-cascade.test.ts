import {
  uniqueBrands,
  typesForBrand,
  articlesFor,
  measuresFor,
  packSizesFor,
  findProduct,
} from '../lib/product-cascade';
import type { Product } from '../lib/products';

const make = (over: Partial<Product>): Product => ({
  id: 'id',
  vendor_account: 'v',
  brand: 'B',
  pnp_article_no: 'p',
  supplier_product_code: 's',
  type: 'T',
  article_description: 'A',
  measure: 'M',
  pack_size: 1,
  source_sheet: 'sheet',
  ...over,
});

const sample: Product[] = [
  make({ id: '1', brand: 'Coca-Cola', type: 'Soda',  article_description: 'Classic', measure: 'ml', pack_size: 330 }),
  make({ id: '2', brand: 'Coca-Cola', type: 'Soda',  article_description: 'Classic', measure: 'ml', pack_size: 500 }),
  make({ id: '3', brand: 'Coca-Cola', type: 'Soda',  article_description: 'Zero',    measure: 'ml', pack_size: 330 }),
  make({ id: '4', brand: 'Coca-Cola', type: 'Water', article_description: 'Bonaqua', measure: 'L',  pack_size: 1   }),
  make({ id: '5', brand: 'Pepsi',     type: 'Soda',  article_description: 'Max',     measure: 'ml', pack_size: 500 }),
  make({ id: '6', brand: 'Pepsi',     type: 'Soda',  article_description: 'Max',     measure: 'ml', pack_size: 500 }), // duplicate
];

describe('uniqueBrands', () => {
  test('returns deduped, sorted brand list', () => {
    expect(uniqueBrands(sample)).toEqual(['Coca-Cola', 'Pepsi']);
  });

  test('returns empty for empty input', () => {
    expect(uniqueBrands([])).toEqual([]);
  });
});

describe('typesForBrand', () => {
  test('returns empty when brand is blank', () => {
    expect(typesForBrand(sample, '')).toEqual([]);
  });

  test('returns deduped, sorted types for the brand', () => {
    expect(typesForBrand(sample, 'Coca-Cola')).toEqual(['Soda', 'Water']);
    expect(typesForBrand(sample, 'Pepsi')).toEqual(['Soda']);
  });

  test('returns empty for unknown brand', () => {
    expect(typesForBrand(sample, 'Unknown')).toEqual([]);
  });
});

describe('articlesFor', () => {
  test('requires both brand and type', () => {
    expect(articlesFor(sample, 'Coca-Cola', '')).toEqual([]);
    expect(articlesFor(sample, '', 'Soda')).toEqual([]);
  });

  test('returns deduped, sorted articles within brand+type', () => {
    expect(articlesFor(sample, 'Coca-Cola', 'Soda')).toEqual(['Classic', 'Zero']);
    expect(articlesFor(sample, 'Coca-Cola', 'Water')).toEqual(['Bonaqua']);
  });
});

describe('measuresFor', () => {
  test('returns measures for the full brand+type+article path', () => {
    expect(measuresFor(sample, 'Coca-Cola', 'Soda', 'Classic')).toEqual(['ml']);
    expect(measuresFor(sample, 'Coca-Cola', 'Water', 'Bonaqua')).toEqual(['L']);
  });

  test('empty when any field missing', () => {
    expect(measuresFor(sample, 'Coca-Cola', 'Soda', '')).toEqual([]);
  });
});

describe('packSizesFor', () => {
  test('returns deduped, string-sorted pack sizes', () => {
    expect(packSizesFor(sample, 'Coca-Cola', 'Soda', 'Classic', 'ml')).toEqual(['330', '500']);
  });

  test('dedupes duplicate rows', () => {
    expect(packSizesFor(sample, 'Pepsi', 'Soda', 'Max', 'ml')).toEqual(['500']);
  });
});

describe('findProduct', () => {
  test('finds exact match', () => {
    const found = findProduct(sample, 'Coca-Cola', 'Soda', 'Classic', 'ml', '330');
    expect(found?.id).toBe('1');
  });

  test('returns undefined when no match', () => {
    expect(findProduct(sample, 'Coca-Cola', 'Soda', 'Classic', 'ml', '999')).toBeUndefined();
  });

  test('matches pack_size as string-equal even though stored as number', () => {
    const found = findProduct(sample, 'Coca-Cola', 'Water', 'Bonaqua', 'L', '1');
    expect(found?.id).toBe('4');
  });
});

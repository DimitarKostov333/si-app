import type { Product } from './products';

export function uniqueBrands(products: Product[]): string[] {
  return [...new Set(products.map((p) => p.brand))].sort();
}

export function typesForBrand(products: Product[], brand: string): string[] {
  if (!brand) return [];
  return [...new Set(products.filter((p) => p.brand === brand).map((p) => p.type))].sort();
}

export function articlesFor(
  products: Product[],
  brand: string,
  type: string
): string[] {
  if (!brand || !type) return [];
  return [
    ...new Set(
      products
        .filter((p) => p.brand === brand && p.type === type)
        .map((p) => p.article_description)
    ),
  ].sort();
}

export function measuresFor(
  products: Product[],
  brand: string,
  type: string,
  article: string
): string[] {
  if (!brand || !type || !article) return [];
  return [
    ...new Set(
      products
        .filter(
          (p) =>
            p.brand === brand &&
            p.type === type &&
            p.article_description === article
        )
        .map((p) => p.measure)
        // NULL/empty measure (seen on data imports without a unit column)
        // would otherwise render an unselectable phantom chip and crash the
        // downstream packSizesFor/findProduct calls.
        .filter((m): m is string => typeof m === 'string' && m.length > 0)
    ),
  ].sort();
}

export function packSizesFor(
  products: Product[],
  brand: string,
  type: string,
  article: string,
  measure: string
): string[] {
  if (!brand || !type || !article || !measure) return [];
  return [
    ...new Set(
      products
        .filter(
          (p) =>
            p.brand === brand &&
            p.type === type &&
            p.article_description === article &&
            p.measure === measure
        )
        .map((p) => p.pack_size)
        .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
        .map((n) => String(n))
    ),
  ].sort();
}

export function findProduct(
  products: Product[],
  brand: string,
  type: string,
  article: string,
  measure: string,
  packSize: string
): Product | undefined {
  return products.find(
    (p) =>
      p.brand === brand &&
      p.type === type &&
      p.article_description === article &&
      p.measure === measure &&
      String(p.pack_size) === packSize
  );
}

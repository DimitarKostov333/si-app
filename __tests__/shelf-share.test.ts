import {
  parseFacings,
  round2,
  summarise,
  rowPct,
  buildPersistRows,
  ShelfRow,
} from '../lib/shelf-share';

const row = (over: Partial<ShelfRow>): ShelfRow => ({
  id: 'r',
  side: 'ours',
  brand: 'BILLIONAIRE',
  description: "BILLIONAIRE BLACK 20'S",
  facings: 1,
  ...over,
});

describe('parseFacings', () => {
  test('accepts decimals, integers and a leading dot', () => {
    expect(parseFacings('2.5')).toBe(2.5);
    expect(parseFacings('2')).toBe(2);
    expect(parseFacings('.5')).toBe(0.5);
    expect(parseFacings('0')).toBe(0);
  });

  test('accepts a comma decimal separator', () => {
    // SA keyboards commonly offer ',' — rejecting it would look like the app
    // ignoring keystrokes.
    expect(parseFacings('2,5')).toBe(2.5);
  });

  test('rejects junk and negatives', () => {
    expect(parseFacings('')).toBeNull();
    expect(parseFacings('abc')).toBeNull();
    expect(parseFacings('-1')).toBeNull();
    expect(parseFacings('1.2.3')).toBeNull();
    expect(parseFacings('1e3')).toBeNull();
  });
});

describe('shelf summary', () => {
  test("reproduces the worked example: 2.5 ours + 6.0 competitor + 1.5 other", () => {
    const rows = [
      row({ id: '1', side: 'ours', facings: 2.5 }),
      row({ id: '2', side: 'competitor', brand: 'MARLBORO', facings: 4 }),
      row({ id: '3', side: 'competitor', brand: 'PETER STUYVESANT', facings: 2 }),
    ];
    const s = summarise(rows, 10);

    expect(s.captured).toBe(8.5);
    expect(s.remaining).toBe(1.5);
    expect(s.isOver).toBe(false);
    expect(s.oursPct).toBe(25);
    expect(s.competitorPct).toBe(60);
    expect(s.otherPct).toBe(15);
    // The whole point: the three shares account for the entire shelf.
    expect(round2(s.oursPct + s.competitorPct + s.otherPct)).toBe(100);
  });

  test('a fully itemised shelf leaves no remainder', () => {
    const rows = [
      row({ id: '1', side: 'ours', facings: 2.5 }),
      row({ id: '2', side: 'competitor', facings: 7.5 }),
    ];
    const s = summarise(rows, 10);
    expect(s.captured).toBe(10);
    expect(s.remaining).toBe(0);
    expect(s.isBalanced).toBe(true);
    expect(s.otherPct).toBe(0);
    expect(round2(s.oursPct + s.competitorPct)).toBe(100);
  });

  test('over-capture is flagged, not silently clamped', () => {
    const rows = [
      row({ id: '1', side: 'ours', facings: 6 }),
      row({ id: '2', side: 'competitor', facings: 6 }),
    ];
    const s = summarise(rows, 10);
    expect(s.isOver).toBe(true);
    expect(s.over).toBe(2);
    expect(s.remaining).toBe(0);
  });

  test('float drift does not leave a balanced shelf looking unbalanced', () => {
    // 0.1 + 0.2 === 0.30000000000000004 in IEEE754. Ten such rows against a
    // total of 3 would never register as balanced without rounding.
    const rows = Array.from({ length: 10 }, (_, i) =>
      row({ id: String(i), side: i % 2 ? 'competitor' : 'ours', facings: 0.3 }),
    );
    const s = summarise(rows, 3);
    expect(s.captured).toBe(3);
    expect(s.isBalanced).toBe(true);
    expect(s.remaining).toBe(0);
  });

  test('an empty shelf is all remainder', () => {
    const s = summarise([], 10);
    expect(s.captured).toBe(0);
    expect(s.remaining).toBe(10);
    expect(s.otherPct).toBe(100);
  });

  test('a zero shelf total yields zero percentages rather than NaN', () => {
    // Guards the division. A NaN would render as "NaN%" on the shelf card.
    const s = summarise([row({ facings: 1 })], 0);
    expect(s.oursPct).toBe(0);
    expect(Number.isNaN(s.oursPct)).toBe(false);
    expect(rowPct(row({ facings: 1 }), 0)).toBe(0);
  });
});

describe('buildPersistRows', () => {
  test('appends an "other" row for the unaccounted remainder', () => {
    const rows = [
      row({ id: '1', side: 'ours', facings: 2.5, productId: 'p1' }),
      row({ id: '2', side: 'competitor', facings: 6, competitorProductId: 'c1' }),
    ];
    const out = buildPersistRows(rows, 10);

    expect(out).toHaveLength(3);
    const other = out.find((r) => r.side === 'other')!;
    expect(other.facings).toBe(1.5);
    expect(other.brand).toBeNull();
    expect(other.product_id).toBeNull();
    // Sums to the shelf total, which is the invariant the report depends on.
    expect(round2(out.reduce((s, r) => s + r.facings, 0))).toBe(10);
  });

  test('omits the "other" row when the shelf is fully itemised', () => {
    const rows = [
      row({ id: '1', side: 'ours', facings: 4 }),
      row({ id: '2', side: 'competitor', facings: 6 }),
    ];
    const out = buildPersistRows(rows, 10);
    expect(out).toHaveLength(2);
    expect(out.some((r) => r.side === 'other')).toBe(false);
  });

  test('carries catalogue ids through, and tolerates their absence', () => {
    // product_id is best-effort: findProduct can fail offline. A row with the
    // right facings and no id still has to persist.
    const out = buildPersistRows(
      [
        row({ id: '1', side: 'ours', facings: 5, productId: 'p1' }),
        row({ id: '2', side: 'competitor', facings: 5, competitorProductId: null }),
      ],
      10,
    );
    expect(out[0].product_id).toBe('p1');
    expect(out[0].competitor_product_id).toBeNull();
    expect(out[1].competitor_product_id).toBeNull();
    expect(out[1].facings).toBe(5);
  });
});

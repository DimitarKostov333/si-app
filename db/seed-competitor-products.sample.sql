-- PLACEHOLDER competitor catalogue.
--
-- These are stand-ins so the cigarettes shelf-share screen is clickable before
-- the real catalogue exists. The brands are real SA cigarette brands but the
-- descriptions, pack sizes and barcodes are INVENTED.
--
-- Barcodes here are in the 200-299 GS1 prefix range, which is reserved for
-- in-store/restricted circulation and is never issued to real products, so a
-- placeholder can never collide with a genuine SKU barcode.
--
-- To replace with the real list: update the rows below (or delete them and
-- insert your own), then re-run this file. `on conflict` makes it idempotent.
-- Anything you no longer want offered should be set active = false rather than
-- deleted, so historical shelf_facings rows keep resolving.

insert into public.competitor_products (brand, article_description, measure, pack_size) values
  ('MARLBORO',         'Marlboro Red 20s',           'PACK', 20),
  ('MARLBORO',         'Marlboro Gold 20s',          'PACK', 20),
  ('PETER STUYVESANT', 'Peter Stuyvesant Blue 20s',  'PACK', 20),
  ('PETER STUYVESANT', 'Peter Stuyvesant Red 20s',   'PACK', 20),
  ('DUNHILL',          'Dunhill Switch 20s',         'PACK', 20),
  ('DUNHILL',          'Dunhill Fine Cut 20s',       'PACK', 20),
  ('ROTHMANS',         'Rothmans Blue 20s',          'PACK', 20),
  ('ROTHMANS',         'Rothmans Red 20s',           'PACK', 20),
  ('CAMEL',            'Camel Filters 20s',          'PACK', 20),
  ('WINSTON',          'Winston Blue 20s',           'PACK', 20)
on conflict (brand, article_description) do update
  set measure = excluded.measure,
      pack_size = excluded.pack_size,
      active = true;

-- One scannable barcode per placeholder SKU, so the competitor scanner can be
-- exercised end to end. kind = 'pack' because a 20s pack is what a rep scans.
insert into public.competitor_barcodes (competitor_product_id, barcode, kind)
select cp.id, b.code, 'pack'
from public.competitor_products cp
join (values
  ('MARLBORO',         'Marlboro Red 20s',          '2000000000017'),
  ('MARLBORO',         'Marlboro Gold 20s',         '2000000000024'),
  ('PETER STUYVESANT', 'Peter Stuyvesant Blue 20s', '2000000000031'),
  ('PETER STUYVESANT', 'Peter Stuyvesant Red 20s',  '2000000000048'),
  ('DUNHILL',          'Dunhill Switch 20s',        '2000000000055'),
  ('DUNHILL',          'Dunhill Fine Cut 20s',      '2000000000062'),
  ('ROTHMANS',         'Rothmans Blue 20s',         '2000000000079'),
  ('ROTHMANS',         'Rothmans Red 20s',          '2000000000086'),
  ('CAMEL',            'Camel Filters 20s',         '2000000000093'),
  ('WINSTON',          'Winston Blue 20s',          '2000000000109')
) as b(brand, descr, code)
  on b.brand = cp.brand and b.descr = cp.article_description
on conflict (barcode) do nothing;

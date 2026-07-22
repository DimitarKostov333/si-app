-- Required schema additions for clock in/out and audit start/end features.
-- Run these against your Supabase database before deploying the new build.

-- 1. time_entries: one row per shift (clock-in / clock-out)
create table if not exists public.time_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  store_id bigint references public.stores(id) on delete set null,
  clocked_in_at timestamptz not null default now(),
  clocked_out_at timestamptz,
  duration_seconds integer,
  created_at timestamptz not null default now()
);

alter table public.time_entries
  add column if not exists store_id bigint references public.stores(id) on delete set null;

create index if not exists time_entries_user_idx
  on public.time_entries(user_id, clocked_in_at desc);
create index if not exists time_entries_store_idx
  on public.time_entries(store_id, clocked_in_at desc);

alter table public.time_entries enable row level security;

drop policy if exists "Users manage their own time entries" on public.time_entries;
create policy "Users manage their own time entries"
  on public.time_entries
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 2. audits: add started_at, ended_at, duration_seconds, order_number
alter table public.audits
  add column if not exists started_at timestamptz,
  add column if not exists ended_at timestamptz,
  add column if not exists duration_seconds integer,
  add column if not exists order_number text;

-- Allow users to UPDATE their own audits so endAudit() can set ended_at /
-- duration_seconds. Without this, the original RLS only granted SELECT and
-- INSERT, so updates silently affected 0 rows and ended_at stayed null.
--
-- The `ended_at IS NULL` clause in `using` makes a closed audit invisible
-- to UPDATE: once a visit is submitted (ended_at set), the row cannot be
-- re-opened or otherwise modified by the rep — useful as a tamper-evident
-- guard against retroactively bending visit-duration metrics.
drop policy if exists "Users can update their own audits" on public.audits;
create policy "Users can update their own audits"
  on public.audits
  for update to authenticated
  using (auth.uid() = user_id and ended_at is null)
  with check (auth.uid() = user_id);

-- 3. audit_id FK on every child table that belongs to an audit.
--    Nullable because older rows captured before this change have no parent audit.
--    on delete set null so deleting an audit row doesn't cascade-delete the data —
--    flip to `on delete cascade` if you want stricter integrity.
alter table public.stock_on_hand
  add column if not exists audit_id bigint references public.audits(id) on delete set null;

alter table public.orders
  add column if not exists audit_id bigint references public.audits(id) on delete set null,
  add column if not exists order_number text;

alter table public.competitor_activity
  add column if not exists audit_id bigint references public.audits(id) on delete set null,
  add column if not exists notes text,
  add column if not exists photo_1_notes text,
  add column if not exists photo_2_notes text;

alter table public.in_store_activity
  add column if not exists audit_id bigint references public.audits(id) on delete set null;

alter table public.trade_evaluation
  add column if not exists audit_id bigint references public.audits(id) on delete set null;

create index if not exists stock_on_hand_audit_idx       on public.stock_on_hand(audit_id);
create index if not exists orders_audit_idx              on public.orders(audit_id);
create index if not exists competitor_activity_audit_idx on public.competitor_activity(audit_id);
create index if not exists in_store_activity_audit_idx   on public.in_store_activity(audit_id);
create index if not exists trade_evaluation_audit_idx    on public.trade_evaluation(audit_id);

-- 3a. Product barcodes (GS1 unit / pack / case GTINs).
--     One row per scannable code; multiple codes can point to the same product.
create table if not exists public.product_barcodes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  barcode text not null,
  kind text not null check (kind in ('unit','pack','case')),
  created_at timestamptz not null default now(),
  unique (barcode)
);
create index if not exists product_barcodes_product_idx on public.product_barcodes(product_id);

alter table public.product_barcodes enable row level security;
drop policy if exists "Authenticated users can read product barcodes" on public.product_barcodes;
create policy "Authenticated users can read product barcodes"
  on public.product_barcodes
  for select
  to authenticated
  using (true);

-- 4. Storage buckets for photo uploads (used by in-store-activity and competitor-activity).
insert into storage.buckets (id, name, public)
values
  ('in-store-photos', 'in-store-photos', true),
  ('competitor-photos', 'competitor-photos', true)
on conflict (id) do update set public = excluded.public;

-- Authenticated users may upload to these buckets. Public read is implicit because the buckets
-- are public — a SELECT policy is unnecessary.
drop policy if exists "Field users upload in-store photos" on storage.objects;
create policy "Field users upload in-store photos"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'in-store-photos');

drop policy if exists "Field users upload competitor photos" on storage.objects;
create policy "Field users upload competitor photos"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'competitor-photos');

-- 5. stock_on_hand: optional share-of-shelf reading captured alongside the count.
--    Nullable — reps may leave it blank, and every pre-existing row predates it.
alter table public.stock_on_hand add column if not exists share_of_shelf integer;

-- =============================================================================
-- 6. Share of shelf (cigarettes screen)
-- =============================================================================
-- Reps measure a cigarette shelf as facings: our SKUs, competitor SKUs, and an
-- "other" remainder, which together make up the whole shelf. Shares are derived
-- (facings / shelf_total), so the rep never does arithmetic on the shop floor.
--
-- Facings are numeric, not integer: half-facings are real (2.5 ours + 7.5 theirs
-- = a 10-facing shelf). The older stock_on_hand.share_of_shelf integer column is
-- superseded by this table for cigarettes; it stays for other categories and is
-- still null on every existing row.

-- 6a. Competitor catalogue. Separate from public.products because these are not
--     ours: no vendor account, no article numbers, and they must never appear in
--     the ordering or stock cascades.
create table if not exists public.competitor_products (
  id uuid primary key default gen_random_uuid(),
  brand text not null,
  article_description text not null,
  measure text,
  pack_size integer,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (brand, article_description)
);
create index if not exists competitor_products_brand_idx on public.competitor_products(brand);

alter table public.competitor_products enable row level security;
drop policy if exists "Authenticated users can read competitor products" on public.competitor_products;
create policy "Authenticated users can read competitor products"
  on public.competitor_products for select to authenticated using (true);

-- 6b. Competitor barcodes. Mirrors product_barcodes rather than extending it,
--     because that table's product_id is NOT NULL against public.products and a
--     polymorphic FK would give up referential integrity on both sides.
create table if not exists public.competitor_barcodes (
  id uuid primary key default gen_random_uuid(),
  competitor_product_id uuid not null references public.competitor_products(id) on delete cascade,
  barcode text not null,
  kind text not null check (kind in ('unit','pack','case')),
  created_at timestamptz not null default now(),
  unique (barcode)
);
create index if not exists competitor_barcodes_product_idx on public.competitor_barcodes(competitor_product_id);

alter table public.competitor_barcodes enable row level security;
drop policy if exists "Authenticated users can read competitor barcodes" on public.competitor_barcodes;
create policy "Authenticated users can read competitor barcodes"
  on public.competitor_barcodes for select to authenticated using (true);

-- 6c. The captured shelf.
create table if not exists public.shelf_facings (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  store_id bigint references public.stores(id) on delete set null,
  audit_id bigint references public.audits(id) on delete set null,

  -- Denormalised onto every row rather than held in a parent table. The offline
  -- queue inserts rows one at a time with no ordering guarantee between them, so
  -- a parent row could arrive after its children (or never). Every other capture
  -- table in this schema is flat for the same reason.
  shelf_total numeric(6,2) not null check (shelf_total > 0),

  -- Which side of the shelf this row counts toward. Always set, and the only
  -- field the totals actually depend on.
  side text not null check (side in ('ours','competitor','other')),

  -- Catalogue links are best-effort. Deliberately nullable and NOT constrained
  -- against `side`: findProduct can fail offline when a rep types a measure by
  -- hand (this is exactly what broke ordering in 1.6.21-1.6.23), and a row with
  -- a correct facing count and no id is far more useful than a rejected insert.
  product_id uuid references public.products(id) on delete set null,
  competitor_product_id uuid references public.competitor_products(id) on delete set null,

  -- Denormalised labels, so a row still reads correctly if a catalogue entry is
  -- renamed or deactivated later. Same reasoning as stock_on_hand.
  brand text,
  article_description text,

  facings numeric(6,2) not null check (facings >= 0),
  scanned boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists shelf_facings_audit_idx on public.shelf_facings(audit_id);
create index if not exists shelf_facings_user_idx  on public.shelf_facings(user_id);

alter table public.shelf_facings enable row level security;
drop policy if exists "Users can insert own shelf facings" on public.shelf_facings;
create policy "Users can insert own shelf facings"
  on public.shelf_facings for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "Users can read own shelf facings" on public.shelf_facings;
create policy "Users can read own shelf facings"
  on public.shelf_facings for select to authenticated using (auth.uid() = user_id);

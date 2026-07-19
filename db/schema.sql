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

-- Skema dasar POS Offline-First untuk Supabase (PostgreSQL)

create table if not exists public.categories (
  id text primary key,
  name text not null,
  color text not null default '#059669',
  sort_order integer not null default 0,
  is_deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb
);

alter table public.categories
  add column if not exists payload jsonb not null default '{}'::jsonb;

create table if not exists public.products (
  id text primary key,
  name text not null,
  sku text not null,
  barcode text,
  category_id text references public.categories(id) on delete set null,
  price numeric(14, 2) not null default 0,
  cost numeric(14, 2) not null default 0,
  stock numeric(14, 2) not null default 0,
  low_stock_threshold numeric(14, 2) not null default 0,
  track_stock boolean not null default true,
  sold_by text not null default 'each',
  variants jsonb not null default '[]'::jsonb,
  is_deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb
);

alter table public.products
  add column if not exists payload jsonb not null default '{}'::jsonb;

alter table public.products
  add column if not exists sold_by text not null default 'each';

create table if not exists public.discounts (
  id text primary key,
  name text not null,
  value_type text not null default 'percent',
  value numeric(14, 2) not null default 0,
  is_deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb
);

alter table public.discounts
  add column if not exists payload jsonb not null default '{}'::jsonb;

alter table public.discounts enable row level security;

grant select, insert, update on public.discounts to anon;

drop policy if exists pos_app_discounts_anon_select on public.discounts;
create policy pos_app_discounts_anon_select
  on public.discounts for select to anon
  using (true);

drop policy if exists pos_app_discounts_anon_insert on public.discounts;
create policy pos_app_discounts_anon_insert
  on public.discounts for insert to anon
  with check (true);

drop policy if exists pos_app_discounts_anon_update on public.discounts;
create policy pos_app_discounts_anon_update
  on public.discounts for update to anon
  using (true)
  with check (true);

create table if not exists public.customers (
  id text primary key,
  name text not null,
  phone text not null,
  email text,
  points integer not null default 0,
  is_deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.shifts (
  id text primary key,
  cashier_name text not null,
  opened_at timestamptz not null,
  closed_at timestamptz,
  opening_cash numeric(14, 2) not null default 0,
  closing_cash numeric(14, 2),
  expected_cash numeric(14, 2),
  cash_difference numeric(14, 2),
  movements jsonb not null default '[]'::jsonb,
  notes text,
  status text not null default 'open',
  is_deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.open_tickets (
  id text primary key,
  label text not null,
  customer_id text references public.customers(id) on delete set null,
  items jsonb not null default '[]'::jsonb,
  discount_amount numeric(14, 2) not null default 0,
  note text,
  created_at timestamptz not null default now(),
  is_deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.transactions (
  id text primary key,
  receipt_no text not null unique,
  shift_id text references public.shifts(id) on delete set null,
  customer_id text references public.customers(id) on delete set null,
  items jsonb not null default '[]'::jsonb,
  subtotal numeric(14, 2) not null default 0,
  discount_total numeric(14, 2) not null default 0,
  tax_amount numeric(14, 2) not null default 0,
  total numeric(14, 2) not null default 0,
  total_cost numeric(14, 2) not null default 0,
  payments jsonb not null default '[]'::jsonb,
  status text not null default 'completed',
  refunded_amount numeric(14, 2) not null default 0,
  note text,
  created_at timestamptz not null default now(),
  is_deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

create index if not exists idx_products_category on public.products(category_id);
create index if not exists idx_products_barcode on public.products(barcode);
create index if not exists idx_transactions_shift on public.transactions(shift_id);
create index if not exists idx_transactions_created_at on public.transactions(created_at);

-- =====================================================================
-- Role & akun sales
-- Jalankan bagian ini di SQL Editor Supabase (aman dijalankan ulang).
-- Catatan: akun & pemisahan data sales dikelola di aplikasi (bukan Supabase
-- Auth). Hash password tersimpan di tabel ini dan bisa dibaca siapa pun yang
-- memegang anon key aplikasi.
-- =====================================================================

create table if not exists public.pos_users (
  id text primary key,
  username text not null,
  display_name text not null default '',
  role text not null default 'sales' check (role in ('superuser', 'sales', 'bazaar')),
  is_active boolean not null default true,
  is_deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb
);

create index if not exists idx_pos_users_username on public.pos_users(username);

alter table public.pos_users enable row level security;

grant select, insert, update on public.pos_users to anon;

drop policy if exists pos_app_users_anon_select on public.pos_users;
create policy pos_app_users_anon_select
  on public.pos_users for select to anon
  using (true);

drop policy if exists pos_app_users_anon_insert on public.pos_users;
create policy pos_app_users_anon_insert
  on public.pos_users for insert to anon
  with check (true);

drop policy if exists pos_app_users_anon_update on public.pos_users;
create policy pos_app_users_anon_update
  on public.pos_users for update to anon
  using (true)
  with check (true);

alter table public.transactions
  add column if not exists sales_id text,
  add column if not exists sales_name text;

alter table public.open_tickets
  add column if not exists sales_id text;

create index if not exists idx_transactions_sales on public.transactions(sales_id);

-- =====================================================================
-- Mode Bazaar
-- Role baru "bazaar" (akun kasir bazaar). Jenis transaksi (harian / bazaar)
-- disimpan di payload transaksi sebagai "channel"; tidak perlu kolom baru.
-- Jalankan di SQL Editor Supabase (aman dijalankan ulang).
-- =====================================================================

alter table public.pos_users drop constraint if exists pos_users_role_check;
alter table public.pos_users
  add constraint pos_users_role_check
  check (role in ('superuser', 'sales', 'bazaar'));

-- =====================================================================
-- Foto bukti bayar (Register Payment)
-- Disimpan di Supabase Storage, bucket privat "payment-proofs".
-- Aplikasi mengompres foto (JPEG, maks 1600 px, ~≤300 KB) sebelum upload.
-- Path file dicatat di payments[].proofPath pada payload transaksi.
-- Jalankan di SQL Editor Supabase (aman dijalankan ulang).
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'payment-proofs',
  'payment-proofs',
  false,
  2097152, -- 2 MB per file (hasil kompres jauh di bawah ini)
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists pos_app_payment_proofs_anon_insert on storage.objects;
create policy pos_app_payment_proofs_anon_insert
  on storage.objects for insert to anon
  with check (bucket_id = 'payment-proofs');

drop policy if exists pos_app_payment_proofs_anon_select on storage.objects;
create policy pos_app_payment_proofs_anon_select
  on storage.objects for select to anon
  using (bucket_id = 'payment-proofs');

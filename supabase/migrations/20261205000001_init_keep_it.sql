-- KEEP IT (키빗) initial schema, RLS policies, and storage bucket

create or replace function public.request_session_id()
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    (current_setting('request.headers', true)::json ->> 'x-client-session-id'),
    ''
  );
$$;

-- 1. Rental Catalog (public read-only)
create table if not exists public.rental_catalog (
  id text primary key,
  art_key text not null,
  name text not null,
  category text not null,
  day_rate integer not null check (day_rate > 0),
  deposit integer not null check (deposit >= 0),
  why text not null,
  description text not null,
  condition_text text not null,
  owner_initial text not null,
  rating numeric(2,1) not null check (rating >= 0 and rating <= 5),
  review_count integer not null default 0,
  included text not null,
  tags text[] not null default '{}',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.rental_catalog enable row level security;
grant select on public.rental_catalog to anon, authenticated;

create policy "Public read rental catalog"
  on public.rental_catalog for select
  to anon, authenticated
  using (true);

-- 2. Storage Applications (session-scoped)
create table if not exists public.storage_applications (
  id uuid primary key default gen_random_uuid(),
  client_session_id text not null check (length(client_session_id) >= 16),
  art_key text not null default 'chair',
  photo_url text,
  item_name text not null,
  category text not null,
  size text not null check (size in ('소형', '중형', '대형')),
  quantity integer not null default 1 check (quantity between 1 and 99),
  lend boolean not null default true,
  period_months integer not null default 3 check (period_months in (1, 3, 6, 12)),
  day_rate integer not null check (day_rate >= 0),
  days_per_month numeric(4,1) not null default 6,
  monthly_income integer not null default 0,
  storage_fee integer not null default 12000,
  monthly_net integer not null default 0,
  listing_title text,
  listing_body text,
  ai_analysis jsonb,
  pickup_date date not null,
  pickup_slot text not null,
  pickup_addr text not null,
  pickup_addr_detail text not null,
  pickup_memo text,
  pay_method text not null,
  status text not null default '수거 예정',
  created_at timestamptz not null default now()
);

create index if not exists idx_storage_applications_session_created
  on public.storage_applications (client_session_id, created_at desc);

alter table public.storage_applications enable row level security;
grant select, insert on public.storage_applications to anon, authenticated;

create policy "Session read own storage applications"
  on public.storage_applications for select
  to anon, authenticated
  using (
    length(public.request_session_id()) >= 16
    and client_session_id = public.request_session_id()
  );

create policy "Session insert own storage applications"
  on public.storage_applications for insert
  to anon, authenticated
  with check (
    length(public.request_session_id()) >= 16
    and client_session_id = public.request_session_id()
  );

-- 3. Rental Orders (session-scoped)
create table if not exists public.rental_orders (
  id uuid primary key default gen_random_uuid(),
  client_session_id text not null check (length(client_session_id) >= 16),
  item_ids text[] not null,
  start_date date not null,
  end_date date not null,
  days integer not null check (days between 1 and 30),
  ship_type text not null check (ship_type in ('fast', 'quick')),
  ship_addr text not null,
  rent_fee integer not null check (rent_fee >= 0),
  deposit integer not null check (deposit >= 0),
  ship_fee integer not null check (ship_fee >= 0),
  service_fee integer not null check (service_fee >= 0),
  total_amount integer not null check (total_amount >= 0),
  pay_method text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_rental_orders_session_created
  on public.rental_orders (client_session_id, created_at desc);

alter table public.rental_orders enable row level security;
grant select, insert on public.rental_orders to anon, authenticated;

create policy "Session read own rental orders"
  on public.rental_orders for select
  to anon, authenticated
  using (
    length(public.request_session_id()) >= 16
    and client_session_id = public.request_session_id()
  );

create policy "Session insert own rental orders"
  on public.rental_orders for insert
  to anon, authenticated
  with check (
    length(public.request_session_id()) >= 16
    and client_session_id = public.request_session_id()
  );

-- 4. Storage Bucket for uploaded item photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('item-photos', 'item-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "Public read item photos"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'item-photos');

create policy "Session upload item photos"
  on storage.objects for insert
  to anon, authenticated
  with check (
    bucket_id = 'item-photos'
    and length(public.request_session_id()) >= 16
    and (storage.foldername(name))[1] = public.request_session_id()
  );

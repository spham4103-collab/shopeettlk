-- ============================================================================
-- Shopee Affiliate Price Tracker - Supabase PostgreSQL Schema
-- Mô hình tham khảo: BeeCost / MuaThôngMinh
-- ============================================================================

-- Extension hỗ trợ UUID và tìm kiếm tiếng Việt / fuzzy search
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- Schema riêng tư cho các hàm bảo mật nội bộ (không expose qua Data API)
create schema if not exists private;

-- ============================================================================
-- 1. BẢNG QUẢN TRỊ VIÊN (Admin Authorization)
-- ============================================================================
create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;

-- Hàm kiểm tra quyền Admin dùng trong RLS (SECURITY DEFINER trong schema private)
create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select auth.uid()) is not null
    and (
      coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin', false)
      or exists (
        select 1
        from public.admin_users au
        where au.user_id = (select auth.uid())
      )
    );
$$;

revoke all on function private.is_admin() from public, anon, authenticated, service_role;
grant usage on schema private to authenticated, service_role;
grant execute on function private.is_admin() to authenticated, service_role;

drop policy if exists "admin_users_select_own" on public.admin_users;
create policy "admin_users_select_own"
  on public.admin_users
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- ============================================================================
-- 1B. BẢNG CẤU HÌNH ĐỘNG (app_settings) - Lưu shopee_affiliate_id
-- ============================================================================
create table if not exists public.app_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);

insert into public.app_settings (key, value)
values ('shopee_affiliate_id', 'THAY_AFFILIATE_ID_CUA_BAN_VAO_DAY')
on conflict (key) do nothing;

alter table public.app_settings enable row level security;

-- ============================================================================
-- 2. BẢNG SẢN PHẨM (products)
-- ============================================================================
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id bigint not null,
  item_id bigint not null,
  title text not null,
  slug text not null,
  category text not null default 'Tổng hợp',
  shop_name text,
  image_url text,
  original_url text not null,
  affiliate_url text not null,
  sub_id text,
  current_price numeric(12, 0) not null check (current_price >= 0),
  original_price numeric(12, 0) check (original_price is null or original_price >= 0),
  min_price numeric(12, 0) not null check (min_price >= 0),
  max_price numeric(12, 0) not null check (max_price >= 0),
  avg_price numeric(12, 0) not null check (avg_price >= 0),
  discount_percent integer not null default 0 check (discount_percent between 0 and 99),
  commission_rate numeric(6, 4) default 0,
  rating_star numeric(3, 2) default 0,
  sold_count integer not null default 0 check (sold_count >= 0),
  price_trend text not null default 'stable' check (price_trend in ('lowest', 'good', 'stable', 'high')),
  source text not null default 'admin' check (source in ('admin', 'user_lookup')),
  view_count integer not null default 1 check (view_count >= 0),
  is_active boolean not null default true,
  is_featured boolean not null default false,
  last_synced_at timestamptz default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_shop_item_unique unique (shop_id, item_id)
);

-- Bổ sung cột an toàn nếu bảng products đã được tạo từ phiên bản trước
alter table public.products
  add column if not exists source text not null default 'admin',
  add column if not exists view_count integer not null default 1,
  add column if not exists is_active boolean not null default true;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'products_source_check'
  ) then
    alter table public.products
      add constraint products_source_check check (source in ('admin', 'user_lookup'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'products_view_count_check'
  ) then
    alter table public.products
      add constraint products_view_count_check check (view_count >= 0);
  end if;
end $$;

-- Indexes tối ưu cho truy vấn lọc, sắp xếp và tìm kiếm trang chủ
create index if not exists idx_products_item_id
  on public.products (item_id);

create index if not exists idx_products_source_active_views
  on public.products (source, is_active, view_count desc);

create index if not exists idx_products_active_created
  on public.products (is_active, created_at desc);

create index if not exists idx_products_category_active
  on public.products (category, is_active, current_price);

create index if not exists idx_products_trend_active
  on public.products (price_trend, is_active, discount_percent desc);

create index if not exists idx_products_discount_active
  on public.products (discount_percent desc)
  where is_active = true;

create index if not exists idx_products_featured_active
  on public.products (is_featured, updated_at desc)
  where is_active = true and is_featured = true;

create index if not exists idx_products_title_trgm
  on public.products using gin (title extensions.gin_trgm_ops);

-- ============================================================================
-- 3. BẢNG LỊCH SỬ BIẾN ĐỘNG GIÁ (price_history)
-- ============================================================================
create table if not exists public.price_history (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products(id) on delete cascade,
  price numeric(12, 0) not null check (price >= 0),
  original_price numeric(12, 0) check (original_price is null or original_price >= 0),
  recorded_at timestamptz not null default now()
);

create index if not exists idx_price_history_product_recorded
  on public.price_history (product_id, recorded_at desc);

-- ============================================================================
-- 4. BẢNG LOG ĐỒNG BỘ GIÁ (sync_logs)
-- ============================================================================
create table if not exists public.sync_logs (
  id bigint generated always as identity primary key,
  triggered_by text not null default 'cron' check (triggered_by in ('cron', 'admin')),
  total_checked integer not null default 0,
  updated_count integer not null default 0,
  failed_count integer not null default 0,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_sync_logs_created_at
  on public.sync_logs (created_at desc);

-- ============================================================================
-- 5. FUNCTIONS & TRIGGERS TỰ ĐỘNG TÍNH CHỈ SỐ GIÁ + UPDATED_AT
-- ============================================================================
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
  before update on public.products
  for each row
  execute function private.set_updated_at();

drop trigger if exists trg_app_settings_updated_at on public.app_settings;
create trigger trg_app_settings_updated_at
  before update on public.app_settings
  for each row
  execute function private.set_updated_at();

-- Tự động tính min_price, max_price, avg_price, discount_percent & price_trend
-- mỗi khi có bản ghi mới trong price_history
create or replace function private.recalculate_product_price_stats()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_min numeric(12, 0);
  v_max numeric(12, 0);
  v_avg numeric(12, 0);
  v_curr numeric(12, 0);
  v_orig numeric(12, 0);
  v_discount integer;
  v_trend text;
begin
  select
    coalesce(min(ph.price), new.price),
    coalesce(max(ph.price), new.price),
    coalesce(round(avg(ph.price)), new.price)
  into v_min, v_max, v_avg
  from public.price_history ph
  where ph.product_id = new.product_id;

  v_curr := new.price;

  select coalesce(new.original_price, p.original_price)
  into v_orig
  from public.products p
  where p.id = new.product_id;

  if v_orig is not null and v_orig > v_curr and v_orig > 0 then
    v_discount := least(99, greatest(0, round(((v_orig - v_curr) / v_orig) * 100)::integer));
  else
    v_discount := 0;
  end if;

  -- Phân loại nhãn giá kiểu BeeCost/MuaThôngMinh
  if v_curr <= v_min then
    v_trend := 'lowest';
  elsif v_avg > 0 and v_curr <= round(v_avg * 0.95) then
    v_trend := 'good';
  elsif v_avg > 0 and v_curr >= round(v_avg * 1.05) then
    v_trend := 'high';
  else
    v_trend := 'stable';
  end if;

  update public.products
  set
    current_price = v_curr,
    original_price = coalesce(new.original_price, original_price),
    min_price = v_min,
    max_price = v_max,
    avg_price = v_avg,
    discount_percent = v_discount,
    price_trend = v_trend,
    last_synced_at = greatest(coalesce(last_synced_at, new.recorded_at), new.recorded_at)
  where id = new.product_id;

  return new;
end;
$$;

drop trigger if exists trg_price_history_recalc on public.price_history;
create trigger trg_price_history_recalc
  after insert on public.price_history
  for each row
  execute function private.recalculate_product_price_stats();

-- ============================================================================
-- 5B. PUBLIC RPC: TĂNG LƯỢT XEM & TỰ ĐỘNG KÍCH HOẠT THEO DÕI (SECURITY DEFINER)
-- ============================================================================
create or replace function public.increment_product_view(
  p_item_id bigint,
  p_threshold integer default 5
)
returns table (
  id uuid,
  item_id bigint,
  view_count integer,
  is_active boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_threshold integer := greatest(1, coalesce(p_threshold, 5));
begin
  return query
  update public.products p
  set
    view_count = coalesce(p.view_count, 0) + 1,
    is_active = case
      when p.is_active = false and (coalesce(p.view_count, 0) + 1) >= v_threshold then true
      else p.is_active
    end
  where p.item_id = p_item_id
  returning p.id, p.item_id, p.view_count, p.is_active;
end;
$$;

revoke all on function public.increment_product_view(bigint, integer) from public;
grant execute on function public.increment_product_view(bigint, integer) to anon, authenticated, service_role;

-- ============================================================================
-- 6. ROW LEVEL SECURITY (RLS) & DATA API GRANTS
-- ============================================================================
alter table public.products enable row level security;
alter table public.price_history enable row level security;
alter table public.sync_logs enable row level security;

-- Cấp quyền cơ bản cho Data API (RLS sẽ kiểm soát chi tiết từng dòng)
grant usage on schema public to anon, authenticated, service_role;
grant select on public.products, public.price_history, public.app_settings to anon;
grant select, insert, update, delete on public.products, public.price_history, public.sync_logs, public.app_settings to authenticated;
grant select on public.admin_users to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- APP SETTINGS POLICIES
drop policy if exists "app_settings_public_read" on public.app_settings;
create policy "app_settings_public_read"
  on public.app_settings
  for select
  to anon, authenticated
  using (true);

drop policy if exists "app_settings_admin_insert" on public.app_settings;
create policy "app_settings_admin_insert"
  on public.app_settings
  for insert
  to authenticated
  with check ((select private.is_admin()));

drop policy if exists "app_settings_admin_update" on public.app_settings;
create policy "app_settings_admin_update"
  on public.app_settings
  for update
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

drop policy if exists "app_settings_admin_delete" on public.app_settings;
create policy "app_settings_admin_delete"
  on public.app_settings
  for delete
  to authenticated
  using ((select private.is_admin()));

-- PRODUCTS POLICIES
drop policy if exists "products_public_read_active" on public.products;
create policy "products_public_read_active"
  on public.products
  for select
  to anon, authenticated
  using (is_active = true or source = 'user_lookup');

drop policy if exists "products_admin_read_all" on public.products;
create policy "products_admin_read_all"
  on public.products
  for select
  to authenticated
  using ((select private.is_admin()));

drop policy if exists "products_admin_insert" on public.products;
create policy "products_admin_insert"
  on public.products
  for insert
  to authenticated
  with check ((select private.is_admin()));

drop policy if exists "products_admin_update" on public.products;
create policy "products_admin_update"
  on public.products
  for update
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

drop policy if exists "products_admin_delete" on public.products;
create policy "products_admin_delete"
  on public.products
  for delete
  to authenticated
  using ((select private.is_admin()));

-- PRICE HISTORY POLICIES
drop policy if exists "price_history_public_read" on public.price_history;
create policy "price_history_public_read"
  on public.price_history
  for select
  to anon, authenticated
  using (
    exists (
      select 1
      from public.products p
      where p.id = product_id
        and (p.is_active = true or p.source = 'user_lookup')
    )
  );

drop policy if exists "price_history_admin_read_all" on public.price_history;
create policy "price_history_admin_read_all"
  on public.price_history
  for select
  to authenticated
  using ((select private.is_admin()));

drop policy if exists "price_history_admin_insert" on public.price_history;
create policy "price_history_admin_insert"
  on public.price_history
  for insert
  to authenticated
  with check ((select private.is_admin()));

drop policy if exists "price_history_admin_delete" on public.price_history;
create policy "price_history_admin_delete"
  on public.price_history
  for delete
  to authenticated
  using ((select private.is_admin()));

-- SYNC LOGS POLICIES (Chỉ Admin xem và ghi)
drop policy if exists "sync_logs_admin_select" on public.sync_logs;
create policy "sync_logs_admin_select"
  on public.sync_logs
  for select
  to authenticated
  using ((select private.is_admin()));

drop policy if exists "sync_logs_admin_insert" on public.sync_logs;
create policy "sync_logs_admin_insert"
  on public.sync_logs
  for insert
  to authenticated
  with check ((select private.is_admin()));

-- ============================================================================
-- 7. BƯỚC THÊM ADMIN ĐẦU TIÊN (Chạy sau khi tạo user trong Authentication -> Users)
-- ============================================================================
-- insert into public.admin_users (user_id, email)
-- values ('UUID_USER_CUA_BAN', 'admin@example.com');

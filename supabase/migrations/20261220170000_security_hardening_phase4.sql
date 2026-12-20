-- Rivo production security hardening, 2026-12-20.
-- Applied to project fduolwqvevmkgmicyviy. This migration preserves public
-- storefront discovery while moving SECURITY DEFINER implementation code out
-- of the exposed public schema and restricting customer/vendor/admin data.

begin;

create schema if not exists rls_private;
revoke all on schema rls_private from public;
grant usage on schema rls_private to anon, authenticated;

-- Move public storefront helpers into a non-exposed schema. The public
-- SECURITY INVOKER wrappers below preserve the existing RPC contract.
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
             where n.nspname='public' and p.proname='get_customer_store_profile'
               and p.prosecdef) then
    alter function public.get_customer_store_profile(uuid) set schema rls_private;
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
             where n.nspname='public' and p.proname='get_customer_stores'
               and p.prosecdef) then
    alter function public.get_customer_stores() set schema rls_private;
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
             where n.nspname='public' and p.proname='is_approved_vendor'
               and p.prosecdef) then
    alter function public.is_approved_vendor(uuid) set schema rls_private;
  end if;
end $$;

grant execute on function rls_private.get_customer_store_profile(uuid) to anon, authenticated;
grant execute on function rls_private.get_customer_stores() to anon, authenticated;
grant execute on function rls_private.is_approved_vendor(uuid) to anon, authenticated;

create or replace function public.get_customer_store_profile(p_vendor_id uuid)
returns table(
  vendor_id uuid, avatar_url text, banner_url text, tagline text,
  store_status text, manual_override boolean, latitude numeric,
  longitude numeric, preparation_time_minutes integer,
  delivery_radius_km numeric, minimum_order numeric,
  business_hours jsonb, shop_name text
)
language sql stable security invoker
set search_path to pg_catalog, public, rls_private, auth, pg_temp
as $$ select * from rls_private.get_customer_store_profile(p_vendor_id); $$;

create or replace function public.get_customer_stores()
returns table(id uuid, shop_name text, status text, avatar_url text)
language sql stable security invoker
set search_path to pg_catalog, public, rls_private, auth, pg_temp
as $$ select * from rls_private.get_customer_stores(); $$;

create or replace function public.is_approved_vendor(p_vendor_id uuid)
returns boolean
language sql stable security invoker
set search_path to pg_catalog, public, rls_private, auth, pg_temp
as $$ select rls_private.is_approved_vendor(p_vendor_id); $$;

revoke all on function public.get_customer_store_profile(uuid) from public;
revoke all on function public.get_customer_stores() from public;
revoke all on function public.is_approved_vendor(uuid) from public;
grant execute on function public.get_customer_store_profile(uuid) to anon, authenticated;
grant execute on function public.get_customer_stores() to anon, authenticated;
grant execute on function public.is_approved_vendor(uuid) to anon, authenticated;

-- Admin identity is linked only by auth_user_id and requires is_active=true.
create or replace function public.is_active_rivo_admin()
returns boolean language sql stable security definer
set search_path to pg_catalog, public, auth, pg_temp
as $$
  select exists (
    select 1 from public.admin_users au
    where au.auth_user_id=(select auth.uid()) and au.is_active is true
  );
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer
set search_path to pg_catalog, public, auth, pg_temp
as $$
  select exists (
    select 1 from public.admin_users au
    where au.auth_user_id=(select auth.uid())
      and au.role='super_admin' and au.is_active is true
  );
$$;

-- Remove broad client execution from SECURITY DEFINER functions. Restore only
-- the explicit customer/vendor/rider/admin RPC surface used by the apps.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure signature
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef
  loop
    execute format('revoke execute on function %s from public, anon, authenticated',r.signature);
  end loop;
end $$;

grant execute on function public.accept_picker_vendor_request(uuid) to authenticated;
grant execute on function public.admin_assign_picker_helper(uuid,uuid,uuid,uuid) to authenticated;
grant execute on function public.admin_auto_link_family_variant_requests() to authenticated;
grant execute on function public.admin_create_vendor_catalogue_product_from_request(uuid,text) to authenticated;
grant execute on function public.admin_decide_vendor_catalogue_match_request(uuid,text,uuid,text) to authenticated;
grant execute on function public.admin_import_universal_catalogue_batch(jsonb) to authenticated;
grant execute on function public.admin_list_vendor_catalogue_match_requests() to authenticated;
grant execute on function public.claim_picker_order(uuid,uuid) to authenticated;
grant execute on function public.classify_vendor_import_master(text,text,text,text,text,text,text) to authenticated;
grant execute on function public.create_multi_vendor_orders(jsonb) to authenticated;
grant execute on function public.current_customer_id() to authenticated;
grant execute on function public.current_rider_id() to authenticated;
grant execute on function public.current_vendor_id() to authenticated;
grant execute on function public.ensure_picker_vendor_link() to authenticated;
grant execute on function public.get_vendor_import_catalogue_details(uuid[]) to authenticated;
grant execute on function public.import_vendor_product(jsonb) to authenticated;
grant execute on function public.import_vendor_product_matched(jsonb) to authenticated;
grant execute on function public.import_vendor_product_with_family(jsonb) to authenticated;
grant execute on function public.import_vendor_products_batch(jsonb) to authenticated;
grant execute on function public.import_vendor_products_batch_with_family(jsonb) to authenticated;
grant execute on function public.is_active_rivo_admin() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.link_vendor_product_to_master(uuid,uuid) to authenticated;
grant execute on function public.mark_customer_support_ticket_read(uuid) to authenticated;
grant execute on function public.mark_picker_task_picked(uuid) to authenticated;
grant execute on function public.release_picker_order(uuid,uuid) to authenticated;
grant execute on function public.request_daily_vendor_settlement() to authenticated;
grant execute on function public.resolve_product_master(uuid) to authenticated;
grant execute on function public.resolve_vendor_import_family_variant(text,text,text,text,text,text,text) to authenticated;
grant execute on function public.resolve_vendor_import_master(text,text,text,text,text,text,text) to authenticated;
grant execute on function public.submit_vendor_catalogue_match_requests(jsonb) to authenticated;

-- Do not allow client execution of account email lookup, picker login email,
-- catalogue staging import, or internal order/financial helpers. Those remain
-- service-role/backend only.

alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;

-- All previously mutable search_path warnings are pinned to trusted schemas.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure signature
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in (
      'create_invoice_on_delivery','generate_rider_code','get_auth_id_from_customer',
      'get_customer_auth_email_by_phone','get_customer_id','handle_order_push_notification',
      'match_master_product','normalize_product_name',
      'set_customer_feedback_updated_at','set_customer_support_ticket_updated_at',
      'update_rivo_store_layout_updated_at'
    )
  loop
    execute format('alter function %s set search_path to pg_catalog, public, auth, extensions, pg_temp',r.signature);
  end loop;
end $$;

-- Customer/vendor/admin-only master catalogue reads. Vendors receive narrow
-- server-side RPC results, not direct access to shared master images.
drop policy if exists universal_products_public_read on public.universal_products;
drop policy if exists "Customers and admins can read master products" on public.universal_products;
drop policy if exists "Only customers and admins can read master products" on public.universal_products;
create policy "Customers and admins can read master products"
on public.universal_products for select to authenticated
using (exists(select 1 from public.customers c where c.auth_user_id=auth.uid()) or public.is_active_rivo_admin());
create policy "Only customers and admins can read master products"
on public.universal_products as restrictive for select to authenticated
using (exists(select 1 from public.customers c where c.auth_user_id=auth.uid()) or public.is_active_rivo_admin());
revoke select on public.universal_products from anon;
grant select on public.universal_products to authenticated;

drop policy if exists "Public can view shared product images" on public.universal_product_images;
drop policy if exists "Customers and admins can view shared product images" on public.universal_product_images;
drop policy if exists "Only customers and admins can read shared product images" on public.universal_product_images;
create policy "Customers and admins can view shared product images"
on public.universal_product_images for select to authenticated
using (exists(select 1 from public.customers c where c.auth_user_id=auth.uid()) or public.is_active_rivo_admin());
create policy "Only customers and admins can read shared product images"
on public.universal_product_images as restrictive for select to authenticated
using (exists(select 1 from public.customers c where c.auth_user_id=auth.uid()) or public.is_active_rivo_admin());
revoke select on public.universal_product_images from anon;
grant select on public.universal_product_images to authenticated;

create or replace function rls_private.get_vendor_catalogue_product_detail(p_product_id uuid)
returns table(
  id uuid,name text,brand text,manufacturer text,barcode text,weight text,
  unit text,pack_size text,product_variant text,packaging_type text,image_url text
)
language plpgsql stable security definer
set search_path to pg_catalog, public, auth, pg_temp
as $$
begin
  if auth.uid() is null or not exists(
    select 1 from public.vendors v
    where v.auth_user_id=auth.uid() and lower(coalesce(v.status,''))='approved'
  ) then raise exception 'Approved vendor session required'; end if;
  return query
  select up.id,up.name,up.brand,up.manufacturer,up.barcode,up.weight,up.unit,
         up.pack_size,up.product_variant,up.packaging_type,up.image_url
  from public.universal_products up
  where up.id=p_product_id and up.status='active' limit 1;
end;
$$;
revoke all on function rls_private.get_vendor_catalogue_product_detail(uuid) from public, anon;
grant execute on function rls_private.get_vendor_catalogue_product_detail(uuid) to authenticated;

create or replace function public.get_vendor_catalogue_product_detail(p_product_id uuid)
returns table(
  id uuid,name text,brand text,manufacturer text,barcode text,weight text,
  unit text,pack_size text,product_variant text,packaging_type text,image_url text
)
language sql stable security invoker
set search_path to pg_catalog, public, rls_private, auth, pg_temp
as $$ select * from rls_private.get_vendor_catalogue_product_detail(p_product_id); $$;
revoke all on function public.get_vendor_catalogue_product_detail(uuid) from public, anon;
grant execute on function public.get_vendor_catalogue_product_detail(uuid) to authenticated;

-- Vendor catalogue detail batch RPC only serves approved vendors.
do $$
declare v_def text;
begin
  select pg_get_functiondef('public.get_vendor_import_catalogue_details(uuid[])'::regprocedure) into v_def;
  v_def := replace(v_def,'WHERE v.auth_user_id = auth.uid()',
    'WHERE v.auth_user_id = auth.uid() AND lower(coalesce(v.status, '''')) = ''approved''');
  execute v_def;
end $$;

-- Private reviews: customer, own vendor, and active admins only.
drop policy if exists reviews_public_read on public.reviews;
drop policy if exists reviews_vendor_read_own on public.reviews;
create policy reviews_vendor_read_own on public.reviews for select to authenticated
using (exists(select 1 from public.vendors v where v.id=reviews.vendor_id and v.auth_user_id=auth.uid()));
drop policy if exists reviews_customer_read_own on public.reviews;
create policy reviews_customer_read_own on public.reviews for select to authenticated
using (exists(select 1 from public.customers c where c.id=reviews.customer_id and c.auth_user_id=auth.uid()));
drop policy if exists reviews_active_admin_read on public.reviews;
create policy reviews_active_admin_read on public.reviews for select to authenticated
using (public.is_active_rivo_admin());

-- Only explicitly public configuration rows can be read anonymously.
drop policy if exists "Allow public read access to platform_settings" on public.platform_settings;
create policy "Allow public read access to platform_settings"
on public.platform_settings for select to anon,authenticated
using (setting_key in ('delivery_config','platform_config','platform_fee','subscription_config'));

-- Public shop-code login rate limit; only service_role can read/write the table
-- or invoke the rate-limit functions.
create table if not exists public.vendor_login_rate_limits(
  ip_hash text primary key,
  window_started_at timestamptz not null default now(),
  attempt_count integer not null default 0,
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.vendor_login_rate_limits enable row level security;
drop policy if exists vendor_login_rate_limits_service_role_only on public.vendor_login_rate_limits;
create policy vendor_login_rate_limits_service_role_only on public.vendor_login_rate_limits
for all to service_role using(true) with check(true);
revoke all on public.vendor_login_rate_limits from public,anon,authenticated;
grant all on public.vendor_login_rate_limits to service_role;

create or replace function public.consume_vendor_login_attempt(p_ip_hash text)
returns boolean language plpgsql security definer
set search_path to pg_catalog,public,auth,pg_temp
as $$
declare v_row public.vendor_login_rate_limits%rowtype;
begin
  if auth.role() <> 'service_role' then raise exception 'Service role access required'; end if;
  if p_ip_hash is null or length(p_ip_hash)<32 or length(p_ip_hash)>128 then raise exception 'Invalid rate-limit key'; end if;
  insert into public.vendor_login_rate_limits(ip_hash,window_started_at,attempt_count,blocked_until,updated_at)
  values(p_ip_hash,now(),0,null,now()) on conflict(ip_hash) do nothing;
  select * into v_row from public.vendor_login_rate_limits where ip_hash=p_ip_hash for update;
  if v_row.blocked_until is not null and v_row.blocked_until>now() then
    update public.vendor_login_rate_limits set updated_at=now() where ip_hash=p_ip_hash;
    return false;
  end if;
  if v_row.blocked_until is not null or v_row.window_started_at<now()-interval '15 minutes' then
    update public.vendor_login_rate_limits set window_started_at=now(),attempt_count=1,blocked_until=null,updated_at=now()
    where ip_hash=p_ip_hash;
    return true;
  end if;
  update public.vendor_login_rate_limits
  set attempt_count=attempt_count+1,
      blocked_until=case when attempt_count+1>5 then now()+interval '15 minutes' else null end,
      updated_at=now()
  where ip_hash=p_ip_hash returning * into v_row;
  return v_row.attempt_count<=5 and v_row.blocked_until is null;
end;
$$;
revoke all on function public.consume_vendor_login_attempt(text) from public,anon,authenticated;
grant execute on function public.consume_vendor_login_attempt(text) to service_role;

create or replace function public.reset_vendor_login_attempts(p_ip_hash text)
returns void language plpgsql security definer
set search_path to pg_catalog,public,auth,pg_temp
as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role access required'; end if;
  delete from public.vendor_login_rate_limits where ip_hash=p_ip_hash;
end;
$$;
revoke all on function public.reset_vendor_login_attempts(text) from public,anon,authenticated;
grant execute on function public.reset_vendor_login_attempts(text) to service_role;

-- A picker can release only an order assigned to that same authenticated worker.
create or replace function public.release_picker_order(p_order_id uuid,p_worker_id uuid)
returns boolean language plpgsql security definer
set search_path to pg_catalog,public,auth,pg_temp
as $$
declare v_worker record; v_order record;
begin
  select w.id,w.vendor_id,w.auth_user_id,w.status into v_worker
  from public.vendor_workers w
  where w.id=p_worker_id and w.auth_user_id=(select auth.uid()) and w.status='active'
  for update;
  if v_worker.id is null then raise exception 'Active worker record not found for this session'; end if;
  select o.id,o.vendor_id,o.order_status,o.picker_worker_id into v_order
  from public.orders o where o.id=p_order_id for update;
  if v_order.id is null or v_order.vendor_id<>v_worker.vendor_id then raise exception 'Order not found for this worker vendor'; end if;
  if v_order.order_status not in ('accepted','preparing') or v_order.picker_worker_id is distinct from v_worker.id then return false; end if;
  update public.orders set picker_worker_id=null,picker_claimed_at=null,updated_at=now()
  where id=p_order_id and vendor_id=v_worker.vendor_id and picker_worker_id=v_worker.id
    and order_status in ('accepted','preparing');
  return found;
end;
$$;

-- Admin-only catalogue RPCs now require an active admin account.
do $$
declare v_def text;
begin
  select pg_get_functiondef('public.admin_create_vendor_catalogue_product_from_request(uuid,text)'::regprocedure) into v_def;
  v_def := replace(v_def,'IF auth.uid() IS NULL OR NOT EXISTS (','IF NOT public.is_active_rivo_admin() OR auth.uid() IS NULL OR NOT EXISTS (');
  v_def := replace(v_def,'SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid()',
    'SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid() AND au.is_active IS TRUE');
  execute v_def;
  select pg_get_functiondef('public.admin_decide_vendor_catalogue_match_request(uuid,text,uuid,text)'::regprocedure) into v_def;
  v_def := replace(v_def,'coalesce(au.is_active, true) = true','au.is_active IS TRUE');
  execute v_def;
  select pg_get_functiondef('public.admin_list_vendor_catalogue_match_requests()'::regprocedure) into v_def;
  v_def := replace(v_def,'IF auth.uid() IS NULL OR NOT EXISTS (','IF NOT public.is_active_rivo_admin() OR auth.uid() IS NULL OR NOT EXISTS (');
  v_def := replace(v_def,'SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid()',
    'SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid() AND au.is_active IS TRUE');
  execute v_def;
end $$;

-- The staging importer is callable only by service_role or an active admin.
do $$
declare v_def text;
begin
  select pg_get_functiondef('public.import_rivocity_catalogue_staging()'::regprocedure) into v_def;
  v_def := replace(v_def,'SET search_path TO ''public''','SET search_path TO ''pg_catalog'', ''public'', ''auth'', ''pg_temp''');
  v_def := replace(v_def,
    'IF auth.uid() IS NOT NULL
     AND coalesce(auth.role(),'''') <> ''service_role''
     AND NOT EXISTS (
       SELECT 1
       FROM public.admin_users au
       WHERE au.auth_user_id = auth.uid()
     )',
    'IF coalesce(auth.role(),'''') <> ''service_role''
     AND NOT public.is_active_rivo_admin()');
  execute v_def;
end $$;

-- Explicitly protect the new private schemas from anonymous use except for
-- the narrowly scoped storefront functions.
revoke all on schema rls_private from public;
grant usage on schema rls_private to anon,authenticated;
commit;

-- Central FCM push notification foundation.
-- This migration is intentionally committed to the feature branch only.
-- It is NOT applied to the production database by this commit.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists public.push_device_tokens (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  app_id text not null check (app_id in ('customer', 'rider', 'vendor', 'admin', 'lane')),
  platform text not null check (platform in ('android', 'ios', 'web')),
  provider text not null default 'fcm' check (provider = 'fcm'),
  token text not null,
  device_id text,
  is_active boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_device_tokens_app_token_key unique (app_id, token)
);

create index if not exists push_device_tokens_user_app_active_idx
  on public.push_device_tokens (auth_user_id, app_id)
  where is_active = true;

alter table public.push_device_tokens enable row level security;

revoke all on public.push_device_tokens from anon, authenticated;
grant select, insert, update, delete on public.push_device_tokens to authenticated;
grant all on public.push_device_tokens to service_role;

drop policy if exists push_tokens_select_own on public.push_device_tokens;
create policy push_tokens_select_own
on public.push_device_tokens
for select to authenticated
using (auth_user_id = (select auth.uid()));

drop policy if exists push_tokens_insert_own_app on public.push_device_tokens;
create policy push_tokens_insert_own_app
on public.push_device_tokens
for insert to authenticated
with check (
  auth_user_id = (select auth.uid())
  and (
    (app_id = 'customer' and exists (
      select 1 from public.customers c where c.auth_user_id = (select auth.uid())
    ))
    or (app_id = 'rider' and exists (
      select 1 from public.riders r where r.auth_user_id = (select auth.uid())
    ))
    or (app_id = 'vendor' and exists (
      select 1 from public.vendors v where v.auth_user_id = (select auth.uid())
    ))
    or (app_id = 'admin' and exists (
      select 1 from public.admin_users a
      where a.auth_user_id = (select auth.uid()) and a.is_active = true
    ))
    or (app_id = 'lane' and (
      exists (select 1 from public.vendor_workers w where w.auth_user_id = (select auth.uid()))
      or exists (select 1 from public.picker_profiles p where p.auth_user_id = (select auth.uid()))
    ))
  )
);

drop policy if exists push_tokens_update_own_app on public.push_device_tokens;
create policy push_tokens_update_own_app
on public.push_device_tokens
for update to authenticated
using (auth_user_id = (select auth.uid()))
with check (
  auth_user_id = (select auth.uid())
  and (
    (app_id = 'customer' and exists (select 1 from public.customers c where c.auth_user_id = (select auth.uid())))
    or (app_id = 'rider' and exists (select 1 from public.riders r where r.auth_user_id = (select auth.uid())))
    or (app_id = 'vendor' and exists (select 1 from public.vendors v where v.auth_user_id = (select auth.uid())))
    or (app_id = 'admin' and exists (
      select 1 from public.admin_users a where a.auth_user_id = (select auth.uid()) and a.is_active = true
    ))
    or (app_id = 'lane' and (
      exists (select 1 from public.vendor_workers w where w.auth_user_id = (select auth.uid()))
      or exists (select 1 from public.picker_profiles p where p.auth_user_id = (select auth.uid()))
    ))
  )
);

drop policy if exists push_tokens_delete_own on public.push_device_tokens;
create policy push_tokens_delete_own
on public.push_device_tokens
for delete to authenticated
using (auth_user_id = (select auth.uid()));

create table if not exists private.notification_push_queue (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null unique references public.notifications(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'sent', 'skipped', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists notification_push_queue_ready_idx
  on private.notification_push_queue (next_attempt_at, created_at)
  where status in ('pending', 'failed');

alter table private.notification_push_queue enable row level security;
revoke all on private.notification_push_queue from public, anon, authenticated;
grant all on private.notification_push_queue to service_role;

create or replace function private.enqueue_notification_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted_at is null
     and new.recipient_type in ('customer', 'rider', 'vendor', 'admin', 'picker') then
    insert into private.notification_push_queue (notification_id)
    values (new.id)
    on conflict (notification_id) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.enqueue_notification_push() from public, anon, authenticated;

drop trigger if exists trg_enqueue_notification_push on public.notifications;
create trigger trg_enqueue_notification_push
after insert on public.notifications
for each row execute function private.enqueue_notification_push();

create or replace function public.claim_notification_push_batch(p_batch_size integer default 25)
returns table (queue_id uuid, notification_id uuid, attempt_number integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with picked as (
    select q.id
    from private.notification_push_queue q
    where q.status in ('pending', 'failed')
      and q.next_attempt_at <= now()
      and q.attempts < 5
    order by q.created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_batch_size, 25), 100))
  ),
  claimed as (
    update private.notification_push_queue q
    set status = 'processing',
        attempts = q.attempts + 1,
        locked_at = now(),
        last_error = null
    from picked
    where q.id = picked.id
    returning q.id, q.notification_id, q.attempts
  )
  select claimed.id, claimed.notification_id, claimed.attempts
  from claimed;
end;
$$;

create or replace function public.complete_notification_push(
  p_queue_id uuid,
  p_result text,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_result not in ('sent', 'skipped', 'retry', 'failed') then
    raise exception 'Invalid push queue result';
  end if;

  update private.notification_push_queue q
  set status = case
        when p_result = 'sent' then 'sent'
        when p_result = 'skipped' then 'skipped'
        when p_result = 'failed' or q.attempts >= 5 then 'failed'
        else 'pending'
      end,
      sent_at = case when p_result = 'sent' then now() else q.sent_at end,
      next_attempt_at = case
        when p_result = 'retry' and q.attempts < 5
          then now() + make_interval(secs => least(3600, 30 * power(2, greatest(q.attempts - 1, 0))::integer))
        else q.next_attempt_at
      end,
      locked_at = null,
      last_error = left(coalesce(p_error, ''), 2000)
  where q.id = p_queue_id;
end;
$$;

revoke all on function public.claim_notification_push_batch(integer) from public, anon, authenticated;
revoke all on function public.complete_notification_push(uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_notification_push_batch(integer) to service_role;
grant execute on function public.complete_notification_push(uuid, text, text) to service_role;

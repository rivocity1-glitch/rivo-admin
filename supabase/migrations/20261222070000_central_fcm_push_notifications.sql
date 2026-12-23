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
  identifier_type text not null default 'token' check (identifier_type in ('token', 'fid')),
  token text not null,
  device_id text,
  is_active boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_device_tokens_app_identifier_key unique (app_id, identifier_type, token)
);

create index if not exists push_device_tokens_user_app_active_idx
  on public.push_device_tokens (auth_user_id, app_id)
  where is_active = true;

alter table public.push_device_tokens enable row level security;

revoke all on public.push_device_tokens from anon, authenticated;
grant select on public.push_device_tokens to authenticated;
grant all on public.push_device_tokens to service_role;

drop policy if exists push_tokens_select_own on public.push_device_tokens;
create policy push_tokens_select_own
on public.push_device_tokens
for select to authenticated
using (auth_user_id = (select auth.uid()));

drop policy if exists push_tokens_insert_own_app on public.push_device_tokens;
drop policy if exists push_tokens_update_own_app on public.push_device_tokens;
drop policy if exists push_tokens_delete_own on public.push_device_tokens;

create or replace function public.register_push_device_token(
  p_app_id text,
  p_platform text,
  p_token text,
  p_identifier_type text default 'fid',
  p_device_id text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$

declare
  v_user_id uuid := auth.uid();
  v_token_id uuid;
  v_allowed boolean := false;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;
  if p_app_id not in ('customer', 'rider', 'vendor', 'admin', 'lane')
     or p_platform not in ('android', 'ios', 'web')
     or p_identifier_type not in ('token', 'fid')
     or p_token is null or length(trim(p_token)) < 20 or length(p_token) > 4096 then
    raise exception 'Invalid push token registration';
  end if;

  case p_app_id
    when 'customer' then
      select exists(select 1 from public.customers c where c.auth_user_id = v_user_id) into v_allowed;
    when 'rider' then
      select exists(select 1 from public.riders r where r.auth_user_id = v_user_id) into v_allowed;
    when 'vendor' then
      select exists(select 1 from public.vendors v where v.auth_user_id = v_user_id) into v_allowed;
    when 'admin' then
      select exists(select 1 from public.admin_users a where a.auth_user_id = v_user_id and a.is_active = true) into v_allowed;
    when 'lane' then
      select (
        exists(select 1 from public.picker_profiles p where p.auth_user_id = v_user_id)
        or exists(select 1 from public.vendor_workers w where w.auth_user_id = v_user_id)
      ) into v_allowed;
  end case;

  if not v_allowed then
    raise exception 'This account is not authorized to register for the requested app';
  end if;

  insert into public.push_device_tokens (
    auth_user_id, app_id, platform, provider, identifier_type, token, device_id,
    is_active, last_seen_at, updated_at
  )
  values (
    v_user_id, p_app_id, p_platform, 'fcm', p_identifier_type, trim(p_token), p_device_id,
    true, now(), now()
  )
  on conflict (app_id, identifier_type, token) do update
  set auth_user_id = excluded.auth_user_id,
      platform = excluded.platform,
      identifier_type = excluded.identifier_type,
      device_id = excluded.device_id,
      is_active = true,
      last_seen_at = now(),
      updated_at = now()
  returning id into v_token_id;

  return v_token_id;
end;
$$;

create or replace function public.unregister_push_device_token(
  p_app_id text,
  p_token text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$

declare
  v_user_id uuid := auth.uid();
  v_deleted integer;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  delete from public.push_device_tokens
  where auth_user_id = v_user_id
    and app_id = p_app_id
    and token = p_token;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

revoke all on function public.register_push_device_token(text, text, text, text, text) from public, anon;
revoke all on function public.unregister_push_device_token(text, text) from public, anon;
grant execute on function public.register_push_device_token(text, text, text, text, text) to authenticated;
grant execute on function public.unregister_push_device_token(text, text) to authenticated;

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


create or replace function private.notify_picker_assignment_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_label text := coalesce(nullif(new.order_number::text, ''), left(new.id::text, 8));
begin
  if new.picker_worker_id is distinct from old.picker_worker_id then
    if old.picker_worker_id is not null then
      insert into public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority
      )
      values (
        old.picker_worker_id,
        'picker',
        case when new.picker_worker_id is null
          then 'Picking assignment cancelled'
          else 'Picking assignment reassigned'
        end,
        case when new.picker_worker_id is null
          then format('Your picking assignment for order #%s has been cancelled.', v_order_label)
          else format('Order #%s has been reassigned to another Picker.', v_order_label)
        end,
        'picker_assignment',
        new.id,
        jsonb_build_object(
          'event', case when new.picker_worker_id is null then 'cancelled' else 'reassigned' end,
          'order_id', new.id,
          'previous_worker_id', old.picker_worker_id,
          'new_worker_id', new.picker_worker_id
        ),
        '/',
        'high'
      );
    end if;

    if new.picker_worker_id is not null then
      insert into public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority
      )
      values (
        new.picker_worker_id,
        'picker',
        'New picking assignment',
        format('Order #%s has been assigned to you. Open RivoCity Lane to view the picking tasks.', v_order_label),
        'picker_assignment',
        new.id,
        jsonb_build_object(
          'event', 'assigned',
          'order_id', new.id,
          'previous_worker_id', old.picker_worker_id,
          'new_worker_id', new.picker_worker_id
        ),
        '/',
        'high'
      );
    end if;
  elsif new.order_status is distinct from old.order_status
        and lower(coalesce(new.order_status::text, '')) in ('cancelled', 'rejected')
        and new.picker_worker_id is not null then
    insert into public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority
    )
    values (
      new.picker_worker_id,
      'picker',
      'Picking stopped for this order',
      format('Order #%s is now %s. Stop any remaining picking work.', v_order_label, lower(new.order_status)),
      'picker_assignment',
      new.id,
      jsonb_build_object(
        'event', 'order_cancelled',
        'order_id', new.id,
        'order_status', new.order_status,
        'worker_id', new.picker_worker_id
      ),
      '/',
      'high'
    );
  end if;

  return new;
end;
$$;

revoke all on function private.notify_picker_assignment_change() from public, anon, authenticated;

drop trigger if exists trg_notify_picker_assignment_change on public.orders;
create trigger trg_notify_picker_assignment_change
after update of picker_worker_id, order_status on public.orders
for each row
execute function private.notify_picker_assignment_change();

create or replace function public.claim_notification_push_batch(p_batch_size integer default 25)
returns table (queue_id uuid, notification_id uuid, attempt_number integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.notification_push_queue q
  set status = 'failed',
      locked_at = null,
      last_error = 'Worker lease expired after final delivery attempt'
  where q.status = 'processing'
    and q.attempts >= 5
    and q.locked_at < now() - interval '5 minutes';

  return query
  with picked as (
    select q.id
    from private.notification_push_queue q
    where (
        (q.status in ('pending', 'failed') and q.next_attempt_at <= now())
        or (q.status = 'processing' and q.locked_at < now() - interval '5 minutes')
      )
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

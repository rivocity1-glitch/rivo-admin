-- Central order-lifecycle notification trigger for RivoCity.
-- NOTE: Committed to feature/central-notification-fixes ONLY.
-- NOT applied to production Supabase (fduolwqvevmkgmicyviy) until explicitly approved.
--
-- Reconciles all order lifecycle events with existing public.orders statuses and
-- deduplicates atomically alongside existing triggers:
--   - trg_notify_vendor_new_order (INSERT -> vendor 'order')
--   - trg_auto_assign_picker_order (creates unassigned order_item_picking_tasks)
--   - trg_notify_picker_assignment_change (UPDATE picker_worker_id -> assigned/reassigned/cancelled)
--
-- Every inserted row in public.notifications automatically fires
-- trg_enqueue_notification_push -> private.notification_push_queue -> FCM.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

-- Atomic deduplication index for active event-tagged notifications.
-- Verified zero existing duplicates before creating this migration.
create unique index if not exists notifications_active_event_dedup_idx
  on public.notifications (recipient_type, recipient_id, reference_id, (metadata->>'event'))
  where deleted_at is null
    and reference_id is not null
    and metadata->>'event' is not null;

create or replace function private.notify_order_lifecycle_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order_label text := coalesce(nullif(new.order_number::text, ''), pg_catalog.left(new.id::text, 8));
  v_new_status text := pg_catalog.lower(coalesce(new.order_status::text, ''));
  v_old_status text := case when tg_op = 'UPDATE' then pg_catalog.lower(coalesce(old.order_status::text, '')) else '' end;
  v_status_changed boolean := (tg_op = 'INSERT') or (v_new_status is distinct from v_old_status);
  v_rider_assigned boolean := (tg_op = 'UPDATE')
    and (new.rider_id is not null)
    and (new.rider_id is distinct from old.rider_id);
  v_customer_route text := '/orders/' || new.id::text;
begin
  -- Ignore no-op updates where neither order_status nor rider_id actually changed.
  if tg_op = 'UPDATE' and not v_status_changed and not v_rider_assigned then
    return new;
  end if;

  -- 1. Order placed (INSERT -> pending): Customer confirmation
  --    (Vendor notification is already inserted by trg_notify_vendor_new_order.)
  if tg_op = 'INSERT' and v_new_status = 'pending' and new.customer_id is not null then
    insert into public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    values (
      new.customer_id,
      'customer',
      'Order placed',
      pg_catalog.format('Your order #%s has been placed and sent to the store.', v_order_label),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_placed',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status
      ),
      v_customer_route,
      'normal',
      false,
      pg_catalog.now(),
      null
    )
    on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      where deleted_at is null
        and reference_id is not null
        and metadata->>'event' is not null
    do nothing;
  end if;

  -- 2a. Vendor accepts order (accepted): Customer update
  if v_status_changed and v_new_status = 'accepted' and new.customer_id is not null then
    insert into public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    values (
      new.customer_id,
      'customer',
      'Order accepted',
      pg_catalog.format('The store accepted your order #%s and will start preparing it soon.', v_order_label),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_accepted',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status
      ),
      v_customer_route,
      'high',
      false,
      pg_catalog.now(),
      null
    )
    on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      where deleted_at is null
        and reference_id is not null
        and metadata->>'event' is not null
    do nothing;
  end if;

  -- 2b. Vendor accepts order (accepted): Notify active Lane Pickers for this store
  --     when no specific picker_worker_id has been assigned yet (because
  --     auto_assign_picker_tasks_for_order creates unassigned tasks with worker_id = NULL,
  --     so trg_notify_picker_assignment_change does not fire on accept).
  --     Excludes vendor-owner self-pick rows so the vendor does not get a self-alert.
  if v_status_changed and v_new_status = 'accepted' and new.vendor_id is not null and new.picker_worker_id is null then
    insert into public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    select
      w.id,
      'picker',
      'Order ready for picking',
      pg_catalog.format('Order #%s was accepted and has picking tasks waiting in RivoCity Lane.', v_order_label),
      'picker_assignment',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_accepted_picker_ready',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status,
        'worker_id', w.id
      ),
      '/',
      'high',
      false,
      pg_catalog.now(),
      null
    from public.vendor_workers w
    where w.vendor_id = new.vendor_id
      and pg_catalog.lower(coalesce(w.status::text, '')) = 'active'
      and w.auth_user_id is not null
      and exists (
        select 1
        from public.picker_profiles p
        where p.auth_user_id = w.auth_user_id
      )
      and not exists (
        select 1
        from public.vendors v
        where v.id = new.vendor_id
          and v.auth_user_id = w.auth_user_id
      )
    on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      where deleted_at is null
        and reference_id is not null
        and metadata->>'event' is not null
    do nothing;
  end if;

  -- 3. Vendor marks preparing (preparing): Customer update
  if v_status_changed and v_new_status = 'preparing' and new.customer_id is not null then
    insert into public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    values (
      new.customer_id,
      'customer',
      'Order is being prepared',
      pg_catalog.format('Your order #%s is now being prepared by the store.', v_order_label),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_preparing',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status
      ),
      v_customer_route,
      'normal',
      false,
      pg_catalog.now(),
      null
    )
    on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      where deleted_at is null
        and reference_id is not null
        and metadata->>'event' is not null
    do nothing;
  end if;

  -- 4a. Order packed / ready_for_pickup: Customer update
  if v_status_changed and v_new_status in ('packed', 'ready_for_pickup') and new.customer_id is not null then
    insert into public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    values (
      new.customer_id,
      'customer',
      'Order packed and ready',
      pg_catalog.format('Your order #%s is packed and ready for pickup by a delivery partner.', v_order_label),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_packed',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status
      ),
      v_customer_route,
      'normal',
      false,
      pg_catalog.now(),
      null
    )
    on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      where deleted_at is null
        and reference_id is not null
        and metadata->>'event' is not null
    do nothing;
  end if;

  -- 4b. Rider pickup notification: STRICTLY when the order is genuinely ready
  --     (packed / ready_for_pickup) AND assigned to that rider.
  --     Handles both single-step updates and Vendor Portal's two-step update
  --     (first order_status = 'packed', then rider_id = <uuid>), as well as
  --     reassignment while packed/ready. Does NOT fire prematurely during accepted/preparing.
  if new.rider_id is not null
     and v_new_status in ('packed', 'ready_for_pickup')
     and (v_status_changed or v_rider_assigned) then
    insert into public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    values (
      new.rider_id,
      'rider',
      'Pickup ready',
      pg_catalog.format('Order #%s is packed and ready for pickup.', v_order_label),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'rider_pickup_ready',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status,
        'rider_id', new.rider_id
      ),
      '/deliveries',
      'high',
      false,
      pg_catalog.now(),
      null
    )
    on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      where deleted_at is null
        and reference_id is not null
        and metadata->>'event' is not null
    do nothing;
  end if;

  -- 5. Rider collects order (picked_up): Customer + Vendor updates
  if v_status_changed and v_new_status = 'picked_up' then
    if new.customer_id is not null then
      insert into public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      values (
        new.customer_id,
        'customer',
        'Order picked up',
        pg_catalog.format('A delivery partner picked up your order #%s from the store.', v_order_label),
        'order',
        new.id,
        pg_catalog.jsonb_build_object(
          'event', 'order_picked_up',
          'order_id', new.id,
          'order_number', v_order_label,
          'order_status', v_new_status
        ),
        v_customer_route,
        'normal',
        false,
        pg_catalog.now(),
        null
      )
      on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        where deleted_at is null
          and reference_id is not null
          and metadata->>'event' is not null
      do nothing;
    end if;

    if new.vendor_id is not null then
      insert into public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      values (
        new.vendor_id,
        'vendor',
        'Rider picked up order',
        pg_catalog.format('Order #%s has been picked up by the assigned delivery partner.', v_order_label),
        'order',
        new.id,
        pg_catalog.jsonb_build_object(
          'event', 'vendor_order_picked_up',
          'order_id', new.id,
          'order_number', v_order_label,
          'order_status', v_new_status
        ),
        '/',
        'normal',
        false,
        pg_catalog.now(),
        null
      )
      on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        where deleted_at is null
          and reference_id is not null
          and metadata->>'event' is not null
      do nothing;
    end if;
  end if;

  -- 6. Rider marks out for delivery (out_for_delivery): Customer high-priority audible push
  if v_status_changed and v_new_status = 'out_for_delivery' and new.customer_id is not null then
    insert into public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    values (
      new.customer_id,
      'customer',
      'Order out for delivery',
      pg_catalog.format('Your order #%s is on the way! Keep your phone handy.', v_order_label),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_out_for_delivery',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status
      ),
      v_customer_route,
      'high',
      false,
      pg_catalog.now(),
      null
    )
    on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      where deleted_at is null
        and reference_id is not null
        and metadata->>'event' is not null
    do nothing;
  end if;

  -- 7. Rider marks delivered (delivered): Customer + Vendor completion notifications
  if v_status_changed and v_new_status = 'delivered' then
    if new.customer_id is not null then
      insert into public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      values (
        new.customer_id,
        'customer',
        'Order delivered',
        pg_catalog.format('Your order #%s has been delivered. Thank you for shopping with RivoCity!', v_order_label),
        'order',
        new.id,
        pg_catalog.jsonb_build_object(
          'event', 'order_delivered',
          'order_id', new.id,
          'order_number', v_order_label,
          'order_status', v_new_status
        ),
        v_customer_route,
        'high',
        false,
        pg_catalog.now(),
        null
      )
      on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        where deleted_at is null
          and reference_id is not null
          and metadata->>'event' is not null
      do nothing;
    end if;

    if new.vendor_id is not null then
      insert into public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      values (
        new.vendor_id,
        'vendor',
        'Order delivered',
        pg_catalog.format('Order #%s has been delivered to the customer.', v_order_label),
        'order',
        new.id,
        pg_catalog.jsonb_build_object(
          'event', 'vendor_order_delivered',
          'order_id', new.id,
          'order_number', v_order_label,
          'order_status', v_new_status
        ),
        '/',
        'normal',
        false,
        pg_catalog.now(),
        null
      )
      on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        where deleted_at is null
          and reference_id is not null
          and metadata->>'event' is not null
      do nothing;
    end if;
  end if;

  -- 8. Cancelled / Rejected: Customer + Vendor alerts
  if v_status_changed and v_new_status in ('cancelled', 'rejected') then
    if new.customer_id is not null then
      insert into public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      values (
        new.customer_id,
        'customer',
        case when v_new_status = 'rejected' then 'Order rejected' else 'Order cancelled' end,
        pg_catalog.format('Your order #%s has been %s.', v_order_label, v_new_status),
        'order',
        new.id,
        pg_catalog.jsonb_build_object(
          'event', 'order_' || v_new_status,
          'order_id', new.id,
          'order_number', v_order_label,
          'order_status', v_new_status
        ),
        v_customer_route,
        'high',
        false,
        pg_catalog.now(),
        null
      )
      on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        where deleted_at is null
          and reference_id is not null
          and metadata->>'event' is not null
      do nothing;
    end if;

    if new.vendor_id is not null then
      insert into public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      values (
        new.vendor_id,
        'vendor',
        case when v_new_status = 'rejected' then 'Order rejected' else 'Order cancelled' end,
        pg_catalog.format('Order #%s is now %s.', v_order_label, v_new_status),
        'order',
        new.id,
        pg_catalog.jsonb_build_object(
          'event', 'vendor_order_' || v_new_status,
          'order_id', new.id,
          'order_number', v_order_label,
          'order_status', v_new_status
        ),
        '/',
        'high',
        false,
        pg_catalog.now(),
        null
      )
      on conflict (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        where deleted_at is null
          and reference_id is not null
          and metadata->>'event' is not null
      do nothing;
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function private.notify_order_lifecycle_events() from public, anon, authenticated;

drop trigger if exists trg_notify_order_lifecycle_events on public.orders;

create trigger trg_notify_order_lifecycle_events
after insert or update of order_status, rider_id on public.orders
for each row
execute function private.notify_order_lifecycle_events();

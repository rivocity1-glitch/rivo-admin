-- Speed up push notification delivery across RivoCity & enrich order lifecycle events.
--
-- Root causes fixed:
--   1. Previously, private.enqueue_notification_push() only inserted into
--      private.notification_push_queue, forcing EVERY notification to wait
--      0-60 seconds for the pg_cron '* * * * *' sweeper.
--      Now it immediately triggers process-push-notification-queue asynchronously
--      via pg_net (non-blocking; failures NEVER affect the order transaction),
--      while pg_cron stays active as the reliable retry/fallback sweeper.
--   2. Adds 'prepared' event handling so Vendors are immediately notified when
--      picking finishes and the order is ready for packing confirmation
--      (without notifying Riders prematurely before packing).
--   3. Includes the store name in the Rider pickup-ready notification and sets
--      ordinary order update priority to 'normal' so Android shows clean
--      notification-shade alerts instead of intrusive heads-up/full-screen popups.
--
-- Dependencies:
--   - pg_net extension enabled
--   - Vault secrets: 'rivo_service_role_key', 'RIVO_PUSH_DISPATCH_SECRET'
--   - Edge function: process-push-notification-queue

CREATE OR REPLACE FUNCTION private.enqueue_notification_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'private', 'public', 'vault', 'net', 'pg_temp'
AS $$
DECLARE
  v_service_role_key text;
  v_dispatch_secret text;
BEGIN
  IF new.deleted_at IS NULL
     AND new.recipient_type IN ('customer', 'rider', 'vendor', 'admin', 'picker') THEN
    INSERT INTO private.notification_push_queue (notification_id)
    VALUES (new.id)
    ON CONFLICT (notification_id) DO NOTHING;

    -- Best-effort immediate async dispatch via pg_net so notifications arrive
    -- in ~1s instead of waiting up to 60s for the pg_cron sweeper.
    -- Wrapped so a missing secret or HTTP error NEVER blocks order writes.
    BEGIN
      SELECT decrypted_secret INTO v_service_role_key
      FROM vault.decrypted_secrets
      WHERE name = 'rivo_service_role_key'
      LIMIT 1;

      SELECT decrypted_secret INTO v_dispatch_secret
      FROM vault.decrypted_secrets
      WHERE name = 'RIVO_PUSH_DISPATCH_SECRET'
      LIMIT 1;

      IF v_service_role_key IS NOT NULL AND v_dispatch_secret IS NOT NULL THEN
        PERFORM net.http_post(
          url := 'https://fduolwqvevmkgmicyviy.supabase.co/functions/v1/process-push-notification-queue',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || v_service_role_key,
            'apikey', v_service_role_key,
            'x-push-dispatch-secret', v_dispatch_secret
          ),
          body := jsonb_build_object('notification_id', new.id),
          timeout_milliseconds := 5000
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- Fall back silently to the 1-minute pg_cron sweeper.
      NULL;
    END;
  END IF;

  RETURN new;
END;
$$;

CREATE OR REPLACE FUNCTION private.notify_order_lifecycle_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_order_label text := coalesce(nullif(new.order_number::text, ''), pg_catalog.left(new.id::text, 8));
  v_new_status text := pg_catalog.lower(coalesce(new.order_status::text, ''));
  v_old_status text := case when tg_op = 'UPDATE' then pg_catalog.lower(coalesce(old.order_status::text, '')) else '' end;
  v_status_changed boolean := (tg_op = 'INSERT') or (v_new_status is distinct from v_old_status);
  v_rider_assigned boolean := (tg_op = 'UPDATE')
    and (new.rider_id is not null)
    and (new.rider_id is distinct from old.rider_id);
  v_customer_route text := '/orders/' || new.id::text;
  v_store_name text := 'the store';
BEGIN
  IF tg_op = 'UPDATE' AND NOT v_status_changed AND NOT v_rider_assigned THEN
    RETURN new;
  END IF;

  IF new.vendor_id IS NOT NULL THEN
    SELECT coalesce(nullif(trim(vp.store_name), ''), nullif(trim(v.shop_name), ''), 'the store')
      INTO v_store_name
    FROM public.vendors v
    LEFT JOIN public.vendor_profiles vp ON vp.vendor_id = v.id
    WHERE v.id = new.vendor_id
    LIMIT 1;
  END IF;

  -- 1. Order placed (INSERT -> pending): Customer confirmation
  IF tg_op = 'INSERT' AND v_new_status = 'pending' AND new.customer_id IS NOT NULL THEN
    INSERT INTO public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    VALUES (
      new.customer_id,
      'customer',
      'Order placed',
      pg_catalog.format('Your order #%s has been placed and sent to %s.', v_order_label, v_store_name),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_placed',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status,
        'store_name', v_store_name
      ),
      v_customer_route,
      'normal',
      false,
      pg_catalog.now(),
      null
    )
    ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      WHERE deleted_at IS NULL
        AND reference_id IS NOT NULL
        AND metadata->>'event' IS NOT NULL
    DO NOTHING;
  END IF;

  -- 2a. Vendor accepts order (accepted): Customer update
  IF v_status_changed AND v_new_status = 'accepted' AND new.customer_id IS NOT NULL THEN
    INSERT INTO public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    VALUES (
      new.customer_id,
      'customer',
      'Order accepted',
      pg_catalog.format('%s accepted your order #%s and will start preparing it soon.', v_store_name, v_order_label),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_accepted',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status,
        'store_name', v_store_name
      ),
      v_customer_route,
      'normal',
      false,
      pg_catalog.now(),
      null
    )
    ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      WHERE deleted_at IS NULL
        AND reference_id IS NOT NULL
        AND metadata->>'event' IS NOT NULL
    DO NOTHING;
  END IF;

  -- 2b. Vendor accepts order (accepted): Active Lane Pickers (excluding vendor owner self-pick)
  IF v_status_changed AND v_new_status = 'accepted' AND new.vendor_id IS NOT NULL AND new.picker_worker_id IS NULL THEN
    INSERT INTO public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    SELECT
      w.id,
      'picker',
      'Order ready for picking',
      pg_catalog.format('Order #%s at %s was accepted and is waiting in RivoCity Lane.', v_order_label, v_store_name),
      'picker_assignment',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_accepted_picker_ready',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status,
        'worker_id', w.id,
        'store_name', v_store_name
      ),
      '/',
      'normal',
      false,
      pg_catalog.now(),
      null
    FROM public.vendor_workers w
    WHERE w.vendor_id = new.vendor_id
      AND pg_catalog.lower(coalesce(w.status::text, '')) = 'active'
      AND w.auth_user_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.picker_profiles p
        WHERE p.auth_user_id = w.auth_user_id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.vendors v
        WHERE v.id = new.vendor_id
          AND v.auth_user_id = w.auth_user_id
      )
    ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      WHERE deleted_at IS NULL
        AND reference_id IS NOT NULL
        AND metadata->>'event' IS NOT NULL
    DO NOTHING;
  END IF;

  -- 3. Preparing: Customer update
  IF v_status_changed AND v_new_status = 'preparing' AND new.customer_id IS NOT NULL THEN
    INSERT INTO public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    VALUES (
      new.customer_id,
      'customer',
      'Order is being prepared',
      pg_catalog.format('Your order #%s is now being prepared by %s.', v_order_label, v_store_name),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_preparing',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status,
        'store_name', v_store_name
      ),
      v_customer_route,
      'normal',
      false,
      pg_catalog.now(),
      null
    )
    ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      WHERE deleted_at IS NULL
        AND reference_id IS NOT NULL
        AND metadata->>'event' IS NOT NULL
    DO NOTHING;
  END IF;

  -- 3b. Prepared (picking completed, awaiting explicit packing confirmation): Vendor notification
  IF v_status_changed AND v_new_status = 'prepared' AND new.vendor_id IS NOT NULL THEN
    INSERT INTO public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    VALUES (
      new.vendor_id,
      'vendor',
      'Order picked — ready to pack',
      pg_catalog.format('All items for order #%s are picked and ready for packing confirmation.', v_order_label),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'vendor_order_prepared',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status,
        'store_name', v_store_name
      ),
      '/',
      'normal',
      false,
      pg_catalog.now(),
      null
    )
    ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      WHERE deleted_at IS NULL
        AND reference_id IS NOT NULL
        AND metadata->>'event' IS NOT NULL
    DO NOTHING;
  END IF;

  -- 4a. Order packed / ready_for_pickup: Customer update
  IF v_status_changed AND v_new_status IN ('packed', 'ready_for_pickup') AND new.customer_id IS NOT NULL THEN
    INSERT INTO public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    VALUES (
      new.customer_id,
      'customer',
      'Order packed and ready',
      pg_catalog.format('Your order #%s at %s is packed and ready for pickup by a delivery partner.', v_order_label, v_store_name),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_packed',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status,
        'store_name', v_store_name
      ),
      v_customer_route,
      'normal',
      false,
      pg_catalog.now(),
      null
    )
    ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      WHERE deleted_at IS NULL
        AND reference_id IS NOT NULL
        AND metadata->>'event' IS NOT NULL
    DO NOTHING;
  END IF;

  -- 4b. Rider pickup ready: STRICTLY when packed/ready_for_pickup AND assigned to rider
  IF new.rider_id IS NOT NULL
     AND v_new_status IN ('packed', 'ready_for_pickup')
     AND (v_status_changed OR v_rider_assigned) THEN
    INSERT INTO public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    VALUES (
      new.rider_id,
      'rider',
      'Pickup ready',
      pg_catalog.format('Order #%s at %s is packed and ready for pickup.', v_order_label, v_store_name),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'rider_pickup_ready',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status,
        'store_name', v_store_name,
        'rider_id', new.rider_id
      ),
      '/deliveries',
      'normal',
      false,
      pg_catalog.now(),
      null
    )
    ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      WHERE deleted_at IS NULL
        AND reference_id IS NOT NULL
        AND metadata->>'event' IS NOT NULL
    DO NOTHING;
  END IF;

  -- 5. Rider collects order (picked_up): Customer + Vendor updates
  IF v_status_changed AND v_new_status = 'picked_up' THEN
    IF new.customer_id IS NOT NULL THEN
      INSERT INTO public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      VALUES (
        new.customer_id,
        'customer',
        'Order picked up',
        pg_catalog.format('A delivery partner picked up your order #%s from %s.', v_order_label, v_store_name),
        'order',
        new.id,
        pg_catalog.jsonb_build_object(
          'event', 'order_picked_up',
          'order_id', new.id,
          'order_number', v_order_label,
          'order_status', v_new_status,
          'store_name', v_store_name
        ),
        v_customer_route,
        'normal',
        false,
        pg_catalog.now(),
        null
      )
      ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        WHERE deleted_at IS NULL
          AND reference_id IS NOT NULL
          AND metadata->>'event' IS NOT NULL
      DO NOTHING;
    END IF;

    IF new.vendor_id IS NOT NULL THEN
      INSERT INTO public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      VALUES (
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
          'order_status', v_new_status,
          'store_name', v_store_name
        ),
        '/',
        'normal',
        false,
        pg_catalog.now(),
        null
      )
      ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        WHERE deleted_at IS NULL
          AND reference_id IS NOT NULL
          AND metadata->>'event' IS NOT NULL
      DO NOTHING;
    END IF;
  END IF;

  -- 6. Out for delivery: Customer update (normal Android shade notification)
  IF v_status_changed AND v_new_status = 'out_for_delivery' AND new.customer_id IS NOT NULL THEN
    INSERT INTO public.notifications (
      recipient_id, recipient_type, title, message, type,
      reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
    )
    VALUES (
      new.customer_id,
      'customer',
      'Order out for delivery',
      pg_catalog.format('Your order #%s from %s is on the way!', v_order_label, v_store_name),
      'order',
      new.id,
      pg_catalog.jsonb_build_object(
        'event', 'order_out_for_delivery',
        'order_id', new.id,
        'order_number', v_order_label,
        'order_status', v_new_status,
        'store_name', v_store_name
      ),
      v_customer_route,
      'normal',
      false,
      pg_catalog.now(),
      null
    )
    ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
      WHERE deleted_at IS NULL
        AND reference_id IS NOT NULL
        AND metadata->>'event' IS NOT NULL
    DO NOTHING;
  END IF;

  -- 7. Delivered: Customer + Vendor updates
  IF v_status_changed AND v_new_status = 'delivered' THEN
    IF new.customer_id IS NOT NULL THEN
      INSERT INTO public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      VALUES (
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
          'order_status', v_new_status,
          'store_name', v_store_name
        ),
        v_customer_route,
        'normal',
        false,
        pg_catalog.now(),
        null
      )
      ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        WHERE deleted_at IS NULL
          AND reference_id IS NOT NULL
          AND metadata->>'event' IS NOT NULL
      DO NOTHING;
    END IF;

    IF new.vendor_id IS NOT NULL THEN
      INSERT INTO public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      VALUES (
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
          'order_status', v_new_status,
          'store_name', v_store_name
        ),
        '/',
        'normal',
        false,
        pg_catalog.now(),
        null
      )
      ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        WHERE deleted_at IS NULL
          AND reference_id IS NOT NULL
          AND metadata->>'event' IS NOT NULL
      DO NOTHING;
    END IF;
  END IF;

  -- 8. Cancelled / Rejected: Customer + Vendor alerts
  IF v_status_changed AND v_new_status IN ('cancelled', 'rejected') THEN
    IF new.customer_id IS NOT NULL THEN
      INSERT INTO public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      VALUES (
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
          'order_status', v_new_status,
          'store_name', v_store_name
        ),
        v_customer_route,
        'normal',
        false,
        pg_catalog.now(),
        null
      )
      ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        WHERE deleted_at IS NULL
          AND reference_id IS NOT NULL
          AND metadata->>'event' IS NOT NULL
      DO NOTHING;
    END IF;

    IF new.vendor_id IS NOT NULL THEN
      INSERT INTO public.notifications (
        recipient_id, recipient_type, title, message, type,
        reference_id, metadata, action_url, priority, is_read, created_at, deleted_at
      )
      VALUES (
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
          'order_status', v_new_status,
          'store_name', v_store_name
        ),
        '/',
        'normal',
        false,
        pg_catalog.now(),
        null
      )
      ON CONFLICT (recipient_type, recipient_id, reference_id, (metadata->>'event'))
        WHERE deleted_at IS NULL
          AND reference_id IS NOT NULL
          AND metadata->>'event' IS NOT NULL
      DO NOTHING;
    END IF;
  END IF;

  RETURN new;
END;
$$;

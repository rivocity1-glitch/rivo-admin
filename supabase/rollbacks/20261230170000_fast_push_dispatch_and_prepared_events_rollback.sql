-- Rollback for 20261230170000_fast_push_dispatch_and_prepared_events.sql
-- Restores queue-only enqueue behaviour (pg_cron continues processing every minute).

CREATE OR REPLACE FUNCTION private.enqueue_notification_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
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

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519200000_fix_push_triggers_auth.sql
--
-- The push triggers need to call the send-push edge function with auth.
-- On Supabase hosted projects, the service_role_key is available via:
--   current_setting('supabase.service_role_key', true)
-- This was added in recent Supabase platform updates.
--
-- If that's not available, we fall back to reading from vault.
-- If neither works, the trigger gracefully no-ops.
-- ═══════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public._get_push_auth()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _key TEXT;
BEGIN
  -- Try Supabase internal setting first (available on hosted projects)
  _key := current_setting('supabase.service_role_key', true);
  IF _key IS NOT NULL AND _key <> '' THEN RETURN _key; END IF;

  -- Try vault
  BEGIN
    SELECT decrypted_secret INTO _key FROM vault.decrypted_secrets WHERE name = 'service_role_key' LIMIT 1;
    IF _key IS NOT NULL THEN RETURN _key; END IF;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.push_notify_new_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE _key TEXT;
BEGIN
  _key := public._get_push_auth();
  IF _key IS NULL THEN RETURN NEW; END IF;

  PERFORM extensions.http_post(
    url := 'https://qeocxmqqhhvulfwvahdg.supabase.co/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'cafe', 'cafe_id', NEW.cafe_id,
      'title', 'New Order #' || UPPER(LEFT(NEW.id::text, 6)),
      'body', NEW.customer_name || ' — ₹' || NEW.total_amount::int,
      'url', '/owner/orders', '_internal', true
    )::text,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || _key
    )::jsonb
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.push_notify_order_ready()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE _key TEXT;
BEGIN
  IF NEW.status <> 'ready' OR OLD.status = 'ready' THEN RETURN NEW; END IF;
  IF NEW.customer_user_id IS NULL THEN RETURN NEW; END IF;

  _key := public._get_push_auth();
  IF _key IS NULL THEN RETURN NEW; END IF;

  PERFORM extensions.http_post(
    url := 'https://qeocxmqqhhvulfwvahdg.supabase.co/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'user', 'user_id', NEW.customer_user_id,
      'title', 'Your order is ready! ☕',
      'body', 'Pick up your order at the counter.',
      'url', '/app/orders', '_internal', true
    )::text,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || _key
    )::jsonb
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.push_notify_new_booking()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE _key TEXT;
BEGIN
  _key := public._get_push_auth();
  IF _key IS NULL THEN RETURN NEW; END IF;

  PERFORM extensions.http_post(
    url := 'https://qeocxmqqhhvulfwvahdg.supabase.co/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'cafe', 'cafe_id', NEW.cafe_id,
      'title', 'New Booking',
      'body', NEW.customer_name || ' — ' || NEW.booking_date || ' ' || NEW.booking_time || ' (' || NEW.persons || ' pax)',
      'url', '/owner/bookings', '_internal', true
    )::text,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || _key
    )::jsonb
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END $$;

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519174000_push_notification_triggers.sql
--
-- Wires DB triggers to call the send-push edge function via pg_net when:
--   1. A new order is placed → notify cafe owner/staff
--   2. Order status changes to 'ready' → notify customer
--   3. A new booking is created → notify cafe owner
--
-- Uses net.http_post (pg_net extension) to call the edge function with
-- service_role auth so it bypasses JWT verification.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- Ensure pg_net is available (it's enabled by default on Supabase)
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- Helper: builds the edge function URL from project settings
CREATE OR REPLACE FUNCTION public._push_function_url()
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT current_setting('app.settings.supabase_url', true) || '/functions/v1/send-push';
$$;

-- ─────────────────────────────────────────────────────────────────────
-- Trigger 1: New order → notify cafe (owner + staff)
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.push_notify_new_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _url TEXT;
  _service_key TEXT;
BEGIN
  _url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'supabase_url' LIMIT 1);
  _service_key := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'service_role_key' LIMIT 1);

  -- Fallback: use the Supabase URL from environment if vault isn't set up
  IF _url IS NULL THEN
    _url := current_setting('app.settings.supabase_url', true);
  END IF;
  IF _service_key IS NULL THEN
    _service_key := current_setting('app.settings.service_role_key', true);
  END IF;

  -- Only fire if we have the required config
  IF _url IS NOT NULL AND _service_key IS NOT NULL THEN
    PERFORM extensions.http_post(
      url := _url || '/functions/v1/send-push',
      body := jsonb_build_object(
        'audience', 'cafe',
        'cafe_id', NEW.cafe_id,
        'title', 'New Order #' || UPPER(LEFT(NEW.id::text, 6)),
        'body', NEW.customer_name || ' — ₹' || NEW.total_amount::int,
        'url', '/owner/orders',
        '_internal', true
      )::text,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || _service_key
      )::jsonb
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never block order creation if push fails
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_push_new_order ON public.orders;
CREATE TRIGGER trg_push_new_order
  AFTER INSERT ON public.orders
  FOR EACH ROW
  WHEN (NEW.payment_method IS NOT NULL)
  EXECUTE FUNCTION public.push_notify_new_order();


-- ─────────────────────────────────────────────────────────────────────
-- Trigger 2: Order ready → notify customer
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.push_notify_order_ready()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _url TEXT;
  _service_key TEXT;
BEGIN
  -- Only fire when status transitions to 'ready'
  IF NEW.status <> 'ready' OR OLD.status = 'ready' THEN RETURN NEW; END IF;
  IF NEW.customer_user_id IS NULL THEN RETURN NEW; END IF;

  _url := current_setting('app.settings.supabase_url', true);
  _service_key := current_setting('app.settings.service_role_key', true);

  IF _url IS NOT NULL AND _service_key IS NOT NULL THEN
    PERFORM extensions.http_post(
      url := _url || '/functions/v1/send-push',
      body := jsonb_build_object(
        'audience', 'user',
        'user_id', NEW.customer_user_id,
        'title', 'Your order is ready! ☕',
        'body', 'Pick up your order at the counter.',
        'url', '/app/orders',
        '_internal', true
      )::text,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || _service_key
      )::jsonb
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_push_order_ready ON public.orders;
CREATE TRIGGER trg_push_order_ready
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW
  WHEN (NEW.status = 'ready' AND OLD.status IS DISTINCT FROM 'ready')
  EXECUTE FUNCTION public.push_notify_order_ready();


-- ─────────────────────────────────────────────────────────────────────
-- Trigger 3: New booking → notify cafe owner
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.push_notify_new_booking()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _url TEXT;
  _service_key TEXT;
BEGIN
  _url := current_setting('app.settings.supabase_url', true);
  _service_key := current_setting('app.settings.service_role_key', true);

  IF _url IS NOT NULL AND _service_key IS NOT NULL THEN
    PERFORM extensions.http_post(
      url := _url || '/functions/v1/send-push',
      body := jsonb_build_object(
        'audience', 'cafe',
        'cafe_id', NEW.cafe_id,
        'title', 'New Booking',
        'body', NEW.customer_name || ' — ' || NEW.booking_date || ' ' || NEW.booking_time || ' (' || NEW.persons || ' pax)',
        'url', '/owner/bookings',
        '_internal', true
      )::text,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || _service_key
      )::jsonb
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_push_new_booking ON public.bookings;
CREATE TRIGGER trg_push_new_booking
  AFTER INSERT ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.push_notify_new_booking();

COMMIT;

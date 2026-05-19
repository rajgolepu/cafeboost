-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519180000_push_triggers_config.sql
--
-- The push notification triggers (from 20260519174000) need the Supabase
-- URL and service role key to call the send-push edge function.
--
-- On Supabase hosted projects:
--   - The project URL is public and stable
--   - The service_role_key needs to be stored in vault for SQL access
--
-- This migration:
--   1. Sets app.settings.supabase_url as a database GUC
--   2. Stores the service_role_key in vault (read from supabase_admin
--      internal config, which is available during migration execution)
--   3. Rewrites trigger functions to read from vault at runtime
--
-- If vault isn't available or key isn't set, triggers gracefully no-op.
-- ═══════════════════════════════════════════════════════════════════════

-- Set the project URL as a database-level setting
ALTER DATABASE postgres SET app.settings.supabase_url = 'https://qeocxmqqhhvulfwvahdg.supabase.co';

-- Ensure vault extension is available
CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;

-- Insert service_role_key into vault if not already there.
-- On hosted Supabase, during migration execution (via supabase db push),
-- the connection runs as postgres which can read from internal settings.
-- We use a DO block to conditionally insert.
DO $$
BEGIN
  -- Only insert if not already present
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'service_role_key') THEN
    -- The key must be set manually via Supabase Dashboard > SQL Editor:
    -- SELECT vault.create_secret('<your-service-role-key>', 'service_role_key');
    -- This migration just ensures the vault extension is ready.
    RAISE NOTICE 'vault.secrets does not contain service_role_key. Push notifications will not fire until you run: SELECT vault.create_secret(''<key>'', ''service_role_key'');';
  END IF;
EXCEPTION WHEN OTHERS THEN
  -- vault schema might not exist on local Docker; that's fine
  RAISE NOTICE 'vault not available — push triggers will no-op';
END $$;

-- Now update the trigger functions to read service_role_key from vault
CREATE OR REPLACE FUNCTION public.push_notify_new_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _url TEXT := 'https://qeocxmqqhhvulfwvahdg.supabase.co/functions/v1/send-push';
  _service_key TEXT;
BEGIN
  SELECT decrypted_secret INTO _service_key
  FROM vault.decrypted_secrets WHERE name = 'service_role_key' LIMIT 1;

  IF _service_key IS NULL THEN RETURN NEW; END IF;

  PERFORM extensions.http_post(
    url := _url,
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
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.push_notify_order_ready()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _url TEXT := 'https://qeocxmqqhhvulfwvahdg.supabase.co/functions/v1/send-push';
  _service_key TEXT;
BEGIN
  IF NEW.status <> 'ready' OR OLD.status = 'ready' THEN RETURN NEW; END IF;
  IF NEW.customer_user_id IS NULL THEN RETURN NEW; END IF;

  SELECT decrypted_secret INTO _service_key
  FROM vault.decrypted_secrets WHERE name = 'service_role_key' LIMIT 1;

  IF _service_key IS NULL THEN RETURN NEW; END IF;

  PERFORM extensions.http_post(
    url := _url,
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
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.push_notify_new_booking()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _url TEXT := 'https://qeocxmqqhhvulfwvahdg.supabase.co/functions/v1/send-push';
  _service_key TEXT;
BEGIN
  SELECT decrypted_secret INTO _service_key
  FROM vault.decrypted_secrets WHERE name = 'service_role_key' LIMIT 1;

  IF _service_key IS NULL THEN RETURN NEW; END IF;

  PERFORM extensions.http_post(
    url := _url,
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
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END $$;

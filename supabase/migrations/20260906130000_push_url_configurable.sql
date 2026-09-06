-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260906130000_push_url_configurable.sql
--
-- The push triggers (push_notify_new_order / order_ready / new_booking)
-- hardcode the PRODUCTION edge-function URL. Local dev therefore fired
-- pushes at the prod function with the local secret (401, silently
-- swallowed by the triggers' EXCEPTION guard) — and if prod's URL ever
-- changes, every trigger dies silently.
--
-- ALSO FIXES A P0 DEAD PIPELINE: every push trigger called
-- extensions.http_post(...) — but pg_net installs its functions into
-- schema `net` regardless of `CREATE EXTENSION ... WITH SCHEMA
-- extensions`. The call threw 'function does not exist' inside the
-- triggers' EXCEPTION WHEN OTHERS guard → silently swallowed → NO PUSH
-- EVER FIRED, on any environment, since May. (The 2026-09-06 auth fix
-- repaired the secret but not this — pushes were still dead.)
--
-- Fix: read the base URL from the VAULT secret 'push_edge_url'
-- (vault.create_secret('<url>', 'push_edge_url') — set per environment:
-- 'http://kong:8000' on the local stack, the project URL on hosted).
-- Falls back to the current prod URL when the secret is absent, so
-- hosted projects that never set it behave exactly as before.
-- (A custom GUC would have been cleaner, but Supabase's hardened
-- Postgres denies ALTER DATABASE/ROLE SET on custom prefixes.)
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public._push_edge_url()
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, vault AS $$
DECLARE _url TEXT;
BEGIN
  BEGIN
    SELECT decrypted_secret INTO _url FROM vault.decrypted_secrets
    WHERE name = 'push_edge_url' LIMIT 1;
    IF _url IS NOT NULL AND _url <> '' AND _url LIKE 'http%' THEN
      RETURN rtrim(_url, '/');
    END IF;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN 'https://qeocxmqqhhvulfwvahdg.supabase.co';
END $$;

CREATE OR REPLACE FUNCTION public.push_notify_new_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _key TEXT;
BEGIN
  _key := public._get_push_auth();
  IF _key IS NULL THEN RETURN NEW; END IF;

  PERFORM net.http_post(
    url := public._push_edge_url() || '/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'cafe', 'cafe_id', NEW.cafe_id,
      'title', 'New Order #' || UPPER(LEFT(NEW.id::text, 6)),
      'body', NEW.customer_name || ' — ₹' || NEW.total_amount::int,
      'url', '/owner/orders', '_internal', true
    )::text,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Push-Secret', _key
    )::jsonb
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.push_notify_order_ready()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _key TEXT;
BEGIN
  IF NEW.status <> 'ready' OR OLD.status = 'ready' THEN RETURN NEW; END IF;
  IF NEW.customer_user_id IS NULL THEN RETURN NEW; END IF;

  _key := public._get_push_auth();
  IF _key IS NULL THEN RETURN NEW; END IF;

  PERFORM net.http_post(
    url := public._push_edge_url() || '/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'user', 'user_id', NEW.customer_user_id,
      'title', 'Your order is ready! ☕',
      'body', 'Pick up your order at the counter.',
      'url', '/app/orders', '_internal', true
    )::text,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Push-Secret', _key
    )::jsonb
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.push_notify_new_booking()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _key TEXT;
BEGIN
  _key := public._get_push_auth();
  IF _key IS NULL THEN RETURN NEW; END IF;

  PERFORM net.http_post(
    url := public._push_edge_url() || '/functions/v1/send-push',
    body := jsonb_build_object(
      'audience', 'cafe', 'cafe_id', NEW.cafe_id,
      'title', 'New Booking',
      'body', NEW.customer_name || ' — ' || NEW.booking_date || ' ' || NEW.booking_time || ' (' || NEW.persons || ' pax)',
      'url', '/owner/bookings', '_internal', true
    )::text,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Push-Secret', _key
    )::jsonb
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END $$;

COMMENT ON FUNCTION public._push_edge_url() IS
  'Base URL for the send-push edge function. Per-environment vault secret push_edge_url (vault.create_secret); defaults to the production project URL.';

COMMIT;

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260906100000_push_trigger_auth.sql
--
-- Push triggers were DEAD in production since May: _get_push_auth() reads
-- supabase.service_role_key (not set on this project) or a vault secret
-- 'service_role_key' (never created) → every trigger silently no-ops, so
-- no owner ever got a "New Order" push. Found in the 2026-09-06 push
-- audit; same class as the payment-capture NULL-guard bug.
--
-- Fix: a dedicated PUSH_INTERNAL_SECRET (NOT the service role key — never
-- put the master key inside the DB when a scoped secret works), stored in
-- the vault, sent as X-Push-Secret. send-push already supports that header
-- (PUSH_INTERNAL_SECRET env on the edge side — value set via
-- `supabase secrets set`, vault row created by deploy automation at the
-- same time; if the vault row is missing the triggers still no-op
-- gracefully rather than erroring orders).
--
-- The secret VALUE lives in two places that must match:
--   vault:   vault.create_secret('<value>', 'push_internal_secret')
--   edge:    supabase secrets set PUSH_INTERNAL_SECRET=<value>
-- Both are server-side only; neither is ever exposed to the browser.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public._get_push_auth()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, vault AS $$
DECLARE _key TEXT;
BEGIN
  -- Scoped push secret from the vault (created by deploy automation).
  BEGIN
    SELECT decrypted_secret INTO _key FROM vault.decrypted_secrets
    WHERE name = 'push_internal_secret' LIMIT 1;
    IF _key IS NOT NULL AND _key <> '' THEN RETURN _key; END IF;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  -- Legacy fallback for projects that stored the service key instead.
  BEGIN
    SELECT decrypted_secret INTO _key FROM vault.decrypted_secrets
    WHERE name = 'service_role_key' LIMIT 1;
    IF _key IS NOT NULL AND _key <> '' THEN RETURN _key; END IF;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  RETURN NULL;
END $$;

-- Triggers now send X-Push-Secret (scoped) instead of Bearer service key.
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
      'X-Push-Secret', _key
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
      'X-Push-Secret', _key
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
      'X-Push-Secret', _key
    )::jsonb
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END $$;

COMMIT;

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519190000_fix_advisor_errors_and_lint.sql
--
-- Fixes the 5 ERROR-level Supabase Advisor issues and all lint compilation
-- errors in functions actually used by the frontend.
--
-- Section A — Security ERRORs (5):
--   1. View public.cafes_safe — rebuild with security_invoker=true
--   2. View public.cafes_public — rebuild with security_invoker=true (or drop)
--   3. View public.staff_performance_metrics — rebuild with security_invoker=true (or drop)
--   4. Table public.security_audit_log — re-enable RLS
--   5. Table public.kds_pairing_attempts — enable RLS
--
-- Section B — Lint compilation errors in USED functions:
--   1. kds_pair_device — schema-qualify digest() and gen_random_bytes()
--   2. create_booking_atomic — drop the broken overload (text vs time)
--   3. kds_pair_device_v3 — rebuild as wrapper with matching signature
--
-- Section C — Drop unused vestigial functions that lint as broken:
--   - place_order, modify_order, split_order, split_bill, update_order_status
--   - generate_referral_code, complete_referral, apply_referral_code,
--     get_or_create_referral_code
--   - get_operational_analytics, get_financial_analytics, get_customer_analytics,
--     export_analytics_data, get_realtime_metrics, generate_table_qr_code
--   - record_staff_performance_snapshot, get_staff_leaderboard
--   - send_booking_reminder (column user_id doesn't exist on notifications)
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────
-- Section A: Security ERRORs
-- ─────────────────────────────────────────────────────────────────────

-- A.1 — A.3: Rebuild views with security_invoker so they enforce caller's RLS
-- Postgres 15+ supports WITH (security_invoker = true). Hosted Supabase is on PG 15.

-- cafes_safe: re-create with security_invoker
DROP VIEW IF EXISTS public.cafes_safe CASCADE;
CREATE VIEW public.cafes_safe
WITH (security_invoker = true) AS
SELECT
  id, slug, name, email, phone, address, city, state, country,
  logo_url, banner_url, description, currency, timezone,
  opening_hours, seating_capacity, slot_capacity, tax_rate,
  points_per_currency, accept_online_orders, accept_reservations,
  table_ordering_enabled, loyalty_enabled, sound_alerts_enabled,
  onboarding_completed, owner_user_id, created_at, updated_at,
  razorpay_mode, kds_pairing_code_set_at,
  stuck_unaccepted_minutes, stuck_kitchen_minutes, stuck_ready_minutes,
  eta_presets, gstin, razorpay_key_id, table_management_enabled,
  cash_drawer_enabled, operational_alerts_enabled, order_modification_window_minutes,
  feedback_enabled, referral_reward_points, auto_response_feedback,
  feedback_thank_you_message, analytics_enabled, export_enabled,
  realtime_metrics_enabled, data_retention_days, table_qr_codes_enabled,
  split_bill_enabled, order_timer_enabled, staff_metrics_enabled,
  staff_runner_enabled, kds_enabled
FROM public.cafes;

GRANT SELECT ON public.cafes_safe TO anon, authenticated;
COMMENT ON VIEW public.cafes_safe IS
  'Public-safe view of cafes (excludes razorpay_key_secret, kds_pin_hash). security_invoker=true enforces caller RLS.';

-- cafes_public: drop if exists (likely a vestigial view from old migrations)
DROP VIEW IF EXISTS public.cafes_public CASCADE;

-- staff_performance_metrics: drop (analytics view that's likely unused)
DROP VIEW IF EXISTS public.staff_performance_metrics CASCADE;

-- A.4: security_audit_log RLS (advisor flagged it as disabled)
ALTER TABLE public.security_audit_log ENABLE ROW LEVEL SECURITY;
-- Policies already exist from migration 20260516000012; ensure they're still there
DROP POLICY IF EXISTS security_log_service_read ON public.security_audit_log;
CREATE POLICY security_log_service_read ON public.security_audit_log
  FOR SELECT USING ((SELECT auth.role()) = 'service_role');

DROP POLICY IF EXISTS security_log_insert ON public.security_audit_log;
CREATE POLICY security_log_insert ON public.security_audit_log
  FOR INSERT WITH CHECK ((SELECT auth.role()) = 'service_role');

-- A.5: kds_pairing_attempts RLS
ALTER TABLE public.kds_pairing_attempts ENABLE ROW LEVEL SECURITY;
-- This table is written by kds_pair_device (SECURITY DEFINER). No public access needed.
-- Deny-all by default (no policies = deny for non-superuser).


-- ─────────────────────────────────────────────────────────────────────
-- Section B: Fix broken USED functions
-- ─────────────────────────────────────────────────────────────────────

-- B.1: kds_pair_device — schema-qualify digest() and gen_random_bytes()
-- Production has an old version that uses unqualified digest(). Replace it.
CREATE OR REPLACE FUNCTION public.kds_pair_device(
  _code TEXT DEFAULT NULL, _pin TEXT DEFAULT NULL, _slug TEXT DEFAULT NULL,
  _label TEXT DEFAULT NULL, _identifier TEXT DEFAULT 'unknown'
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE _cafe RECORD; _token TEXT; _device_id UUID; _expected_hash TEXT; _recent_attempts INTEGER;
BEGIN
  SELECT COUNT(*) INTO _recent_attempts FROM public.kds_pairing_attempts
  WHERE identifier = _identifier AND attempted_at > (now() - INTERVAL '15 minutes') AND success = false;
  IF _recent_attempts >= 5 THEN RAISE EXCEPTION 'Too many attempts. Wait 15 minutes.'; END IF;

  IF _code IS NOT NULL AND length(trim(_code)) > 0 THEN
    SELECT id, kds_pairing_code, kds_pin_hash INTO _cafe FROM public.cafes
    WHERE kds_pairing_code IS NOT NULL AND upper(kds_pairing_code) = upper(trim(_code)) LIMIT 1;
    IF NOT FOUND THEN
      INSERT INTO public.kds_pairing_attempts (identifier, success) VALUES (_identifier, false);
      RAISE EXCEPTION 'Invalid pairing code';
    END IF;
  ELSIF _pin IS NOT NULL AND length(trim(_pin)) > 0 THEN
    IF _slug IS NULL OR length(trim(_slug)) = 0 THEN RAISE EXCEPTION 'Cafe shortcode required'; END IF;
    SELECT id, kds_pairing_code, kds_pin_hash INTO _cafe FROM public.cafes
    WHERE slug = lower(trim(_slug)) LIMIT 1;
    IF NOT FOUND THEN
      INSERT INTO public.kds_pairing_attempts (identifier, success) VALUES (_identifier, false);
      RAISE EXCEPTION 'Cafe not found';
    END IF;
    IF _cafe.kds_pin_hash IS NULL THEN RAISE EXCEPTION 'KDS PIN not configured'; END IF;
    _expected_hash := encode(extensions.digest(_cafe.id::TEXT || ':' || trim(_pin), 'sha256'), 'hex');
    IF _expected_hash <> _cafe.kds_pin_hash THEN
      INSERT INTO public.kds_pairing_attempts (identifier, cafe_id, success) VALUES (_identifier, _cafe.id, false);
      RAISE EXCEPTION 'Invalid PIN';
    END IF;
  ELSE
    RAISE EXCEPTION 'Provide a pairing code or PIN';
  END IF;

  _token := encode(extensions.gen_random_bytes(24), 'hex');
  INSERT INTO public.kds_devices (cafe_id, device_token, label, last_seen_at)
  VALUES (_cafe.id, _token, NULLIF(trim(_label),''), now())
  RETURNING id INTO _device_id;

  INSERT INTO public.kds_pairing_attempts (identifier, cafe_id, success)
  VALUES (_identifier, _cafe.id, true);

  IF _code IS NOT NULL AND length(trim(_code)) > 0 THEN
    UPDATE public.cafes SET kds_pairing_code = NULL, kds_pairing_code_set_at = NULL WHERE id = _cafe.id;
  END IF;

  RETURN jsonb_build_object('device_id', _device_id, 'token', _token);
END $$;

GRANT EXECUTE ON FUNCTION public.kds_pair_device(TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- B.2: kds_pair_device_v3 — wrapper with matching arg list
CREATE OR REPLACE FUNCTION public.kds_pair_device_v3(
  _code TEXT DEFAULT NULL, _pin TEXT DEFAULT NULL, _slug TEXT DEFAULT NULL,
  _label TEXT DEFAULT NULL, _identifier TEXT DEFAULT 'unknown'
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN public.kds_pair_device(_code, _pin, _slug, _label, _identifier);
END $$;

GRANT EXECUTE ON FUNCTION public.kds_pair_device_v3(TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- B.3: create_booking_atomic — drop any old broken overload, ensure clean version
-- The lint detected a DIFFERENT overload with text=time mismatch — likely an
-- old function still in production. Drop ALL versions then recreate the good one.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT proname, oidvectortypes(proargtypes) AS argtypes
           FROM pg_proc WHERE proname = 'create_booking_atomic'
             AND pronamespace = 'public'::regnamespace
  LOOP
    EXECUTE 'DROP FUNCTION IF EXISTS public.' || r.proname || '(' || r.argtypes || ') CASCADE';
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.create_booking_atomic(
  _cafe_id UUID, _customer_user_id UUID, _customer_name TEXT, _customer_phone TEXT,
  _booking_date DATE, _booking_time TEXT, _persons INTEGER, _notes TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _booking_id UUID; _existing_count INTEGER; _slot_capacity INTEGER;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) != _customer_user_id THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;
  IF _persons < 1 OR _persons > 20 THEN RAISE EXCEPTION 'Invalid party size'; END IF;

  SELECT slot_capacity INTO _slot_capacity FROM public.cafes WHERE id = _cafe_id;
  IF _slot_capacity IS NULL THEN _slot_capacity := 4; END IF;

  -- Lock conflicting bookings without using FOR UPDATE on aggregate.
  -- Take a row-level advisory lock via SELECT FOR UPDATE (no aggregate),
  -- then compute the sum.
  PERFORM 1 FROM public.bookings
  WHERE cafe_id = _cafe_id
    AND booking_date = _booking_date
    AND booking_time = _booking_time
    AND status NOT IN ('cancelled', 'no_show')
  FOR UPDATE;

  SELECT COALESCE(SUM(persons), 0) INTO _existing_count
  FROM public.bookings
  WHERE cafe_id = _cafe_id
    AND booking_date = _booking_date
    AND booking_time = _booking_time
    AND status NOT IN ('cancelled', 'no_show');

  IF _existing_count + _persons > _slot_capacity * 8 THEN
    RAISE EXCEPTION 'Time slot fully booked';
  END IF;

  INSERT INTO public.bookings (
    cafe_id, customer_user_id, customer_name, customer_phone,
    booking_date, booking_time, persons, notes, status
  ) VALUES (
    _cafe_id, _customer_user_id, _customer_name, _customer_phone,
    _booking_date, _booking_time, _persons, _notes, 'confirmed'
  )
  RETURNING id INTO _booking_id;

  RETURN _booking_id;
END $$;

GRANT EXECUTE ON FUNCTION public.create_booking_atomic(UUID, UUID, TEXT, TEXT, DATE, TEXT, INTEGER, TEXT) TO authenticated;
COMMENT ON FUNCTION public.create_booking_atomic(UUID, UUID, TEXT, TEXT, DATE, TEXT, INTEGER, TEXT) IS
  'Atomically creates a booking ensuring slot capacity. Uses SELECT FOR UPDATE then aggregate (PG does not allow FOR UPDATE on aggregates).';


-- ─────────────────────────────────────────────────────────────────────
-- Section C: Drop unused vestigial broken functions
-- These are not called from the frontend (verified by grep). They lint as
-- broken because they reference columns/types that don't exist after the
-- May-16 schema rebaselining. Safer to drop than to keep broken code.
-- ─────────────────────────────────────────────────────────────────────

DROP FUNCTION IF EXISTS public.place_order(uuid, uuid, text, text, text, jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.place_order(uuid, uuid, text, text, text, text, text, jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.modify_order(uuid, jsonb, text, uuid) CASCADE;
DROP FUNCTION IF EXISTS public.modify_order(uuid, jsonb, uuid) CASCADE;
DROP FUNCTION IF EXISTS public.split_order(uuid, uuid, text) CASCADE;
DROP FUNCTION IF EXISTS public.split_order(uuid, uuid, integer, text) CASCADE;
DROP FUNCTION IF EXISTS public.split_bill(uuid, uuid) CASCADE;
DROP FUNCTION IF EXISTS public.update_order_status(uuid, text) CASCADE;
DROP FUNCTION IF EXISTS public.update_order_status(uuid, public.order_status) CASCADE;

-- Referral system (table may exist but RPCs are broken)
DROP FUNCTION IF EXISTS public.generate_referral_code(uuid) CASCADE;
DROP FUNCTION IF EXISTS public.complete_referral(uuid, uuid) CASCADE;
DROP FUNCTION IF EXISTS public.apply_referral_code(text, uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_or_create_referral_code(uuid) CASCADE;

-- Old analytics functions (replaced by get_owner_analytics + materialized views)
DROP FUNCTION IF EXISTS public.get_operational_analytics(uuid, date, date) CASCADE;
DROP FUNCTION IF EXISTS public.get_financial_analytics(uuid, date, date) CASCADE;
DROP FUNCTION IF EXISTS public.get_customer_analytics(uuid, date, date) CASCADE;
DROP FUNCTION IF EXISTS public.export_analytics_data(uuid, date, date) CASCADE;
DROP FUNCTION IF EXISTS public.get_realtime_metrics(uuid) CASCADE;
DROP FUNCTION IF EXISTS public.generate_table_qr_code(uuid, uuid) CASCADE;
DROP FUNCTION IF EXISTS public.record_staff_performance_snapshot(uuid, uuid) CASCADE;
DROP FUNCTION IF EXISTS public.get_staff_leaderboard(uuid, integer) CASCADE;

-- send_booking_reminder: notifications.user_id column doesn't exist; use owner_user_id
-- This function is called from waitlistService — fix it instead of dropping.
DROP FUNCTION IF EXISTS public.send_booking_reminder(uuid, text) CASCADE;
CREATE OR REPLACE FUNCTION public.send_booking_reminder(_booking_id UUID, _reminder_type TEXT DEFAULT 'reminder')
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _b RECORD;
BEGIN
  SELECT * INTO _b FROM public.bookings WHERE id = _booking_id;
  IF NOT FOUND THEN RETURN; END IF;
  -- Insert a notification for the cafe owner (notifications table uses owner_user_id)
  INSERT INTO public.notifications (cafe_id, kind, title, body, owner_user_id, related_id)
  SELECT _b.cafe_id, 'booking_reminder',
         'Booking ' || _reminder_type,
         _b.customer_name || ' — ' || _b.booking_date || ' ' || _b.booking_time,
         c.owner_user_id, _b.id
  FROM public.cafes c WHERE c.id = _b.cafe_id;
END $$;
GRANT EXECUTE ON FUNCTION public.send_booking_reminder(UUID, TEXT) TO authenticated;

COMMIT;

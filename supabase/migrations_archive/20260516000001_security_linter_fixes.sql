-- ============================================================
-- MIGRATION: 20260516000001_security_linter_fixes.sql
-- Date: 2026-05-16
-- Purpose: Fix compilation bugs and security linter findings.
-- Source: Supabase db lint audit + Gemini/Claude cross-verification.
-- ============================================================

-- ============================================================
-- SECTION 0: COMPILATION BUG FIXES
-- ============================================================

-- 0A. Add 'waitlisted' to booking_status enum (used by add_to_waitlist function)
ALTER TYPE public.booking_status ADD VALUE IF NOT EXISTS 'waitlisted';

-- 0B. Fix checked_out_at column missing from bookings table
--     get_operational_analytics references b.checked_out_at but column doesn't exist
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS checked_out_at TIMESTAMPTZ;

-- 0B. Fix invalid enum value 'cook' → 'chef' in update_order_status
--     The app_role enum has 'chef', not 'cook'
CREATE OR REPLACE FUNCTION public.update_order_status(
  _order_id UUID,
  _status TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _o RECORD;
  _u UUID := auth.uid();
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  SELECT * INTO _o FROM public.orders WHERE id = _order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

  -- Allow: owner, any staff role (fixed 'cook' → 'chef', removed duplicate 'runner')
  IF NOT (public.is_cafe_owner(_u, _o.cafe_id)
          OR public.has_cafe_staff_role(_u, _o.cafe_id, 'chef')
          OR public.has_cafe_staff_role(_u, _o.cafe_id, 'runner')
          OR public.has_cafe_staff_role(_u, _o.cafe_id, 'waiter')) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  UPDATE public.orders SET status = _status::public.order_status, updated_at = now() WHERE id = _order_id;
  RETURN jsonb_build_object('ok', true, 'order_id', _order_id, 'new_status', _status);
END;
$$;

-- 0C. Fix create_booking_atomic: FOR UPDATE cannot be used with aggregate functions
-- Drop the broken overload from 20260507000004 that uses TIME instead of TEXT
DROP FUNCTION IF EXISTS public.create_booking_atomic(UUID, UUID, TEXT, TEXT, DATE, TIME, INTEGER, TEXT);

CREATE OR REPLACE FUNCTION public.create_booking_atomic(
  _cafe_id UUID,
  _customer_user_id UUID,
  _customer_name TEXT,
  _customer_phone TEXT,
  _booking_date DATE,
  _booking_time TEXT,
  _persons INTEGER,
  _notes TEXT DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _booking_id UUID;
  _existing_count INTEGER;
  _slot_capacity INTEGER;
BEGIN
  IF _persons < 1 OR _persons > 20 THEN
    RAISE EXCEPTION 'Invalid party size';
  END IF;

  -- Get cafe slot capacity with row lock
  SELECT slot_capacity INTO _slot_capacity
  FROM public.cafes
  WHERE id = _cafe_id
  FOR UPDATE;

  IF _slot_capacity IS NULL THEN
    _slot_capacity := 4; -- default
  END IF;

  -- Lock existing bookings for this slot (no aggregate in FOR UPDATE)
  CREATE TEMP TABLE _locked_bookings ON COMMIT DROP AS
    SELECT id, persons FROM public.bookings
    WHERE cafe_id = _cafe_id
      AND booking_date = _booking_date
      AND booking_time = _booking_time
      AND status NOT IN ('cancelled', 'no_show')
    FOR UPDATE;

  SELECT COALESCE(SUM(persons), 0) INTO _existing_count FROM _locked_bookings;

  IF _existing_count + _persons > _slot_capacity * 8 THEN
    RAISE EXCEPTION 'Time slot is fully booked';
  END IF;

  -- Create the booking
  INSERT INTO public.bookings (
    cafe_id, customer_user_id, customer_name, customer_phone,
    booking_date, booking_time, persons, notes, status
  ) VALUES (
    _cafe_id, _customer_user_id, _customer_name, _customer_phone,
    _booking_date, _booking_time, _persons, _notes, 'confirmed'
  ) RETURNING id INTO _booking_id;

  RETURN _booking_id;
END;
$$;

-- ============================================================
-- SECTION 1: SECURITY DEFINER VIEW FIXES
-- ============================================================

-- 1A. Revoke public access to cafes_public view (frontend uses cafes table directly)
REVOKE SELECT ON public.cafes_public FROM anon, authenticated;

-- 1B. Drop unused staff_performance_metrics view (frontend uses RPCs)
DROP VIEW IF EXISTS public.staff_performance_metrics;

-- ============================================================
-- SECTION 2: ENABLE RLS ON EXPOSED TABLES
-- ============================================================

-- 2A. security_audit_log: only service_role should read
ALTER TABLE public.security_audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "security_audit_log_service_read" ON public.security_audit_log
  FOR SELECT USING (auth.role() = 'service_role');

CREATE POLICY "security_audit_log_authenticated_insert" ON public.security_audit_log
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

-- 2B. kds_pairing_attempts: deny all direct access (only accessed via kds_pair_device_v3 function)
ALTER TABLE public.kds_pairing_attempts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "kds_pairing_attempts_deny_all" ON public.kds_pairing_attempts
  FOR ALL USING (false);

-- ============================================================
-- SECTION 3: MATERIALIZED VIEW CLEANUP
-- ============================================================

-- 3A. Drop superseded materialized view (replaced by mv_cafe_daily_stats)
DROP MATERIALIZED VIEW IF EXISTS public.cafe_daily_metrics CASCADE;

-- 3B. Revoke anon access to mv_cafe_daily_stats (frontend uses get_owner_analytics RPC)
REVOKE SELECT ON public.mv_cafe_daily_stats FROM anon;

-- ============================================================
-- SECTION 4: FIX OVERLY PERMISSIVE PROFILE POLICY
-- ============================================================

-- The profiles_trigger_insert policy with WITH CHECK (true) is redundant.
-- The handle_new_user() trigger is SECURITY DEFINER and already bypasses RLS.
-- Removing it restores the stricter profiles_self_insert policy (auth.uid() = user_id).
DROP POLICY IF EXISTS "profiles_trigger_insert" ON public.profiles;

-- ============================================================
-- SECTION 5: FIX search_path ON 27 FUNCTIONS (formerly Section 6)
-- ============================================================

-- Use ALTER FUNCTION to add SET search_path = public.
-- This is non-destructive (doesn't change function body).

-- Tier 1: SECURITY DEFINER functions (24)
ALTER FUNCTION public.set_payment_method(UUID, TEXT) SET search_path = public;
ALTER FUNCTION public.cleanup_old_analytics_data() SET search_path = public;
ALTER FUNCTION public.generate_referral_code(UUID) SET search_path = public;
ALTER FUNCTION public.complete_referral(UUID, UUID) SET search_path = public;
ALTER FUNCTION public.get_customer_favorites(UUID, UUID) SET search_path = public;
ALTER FUNCTION public.get_cafe_feedback_analytics(UUID, INTEGER) SET search_path = public;
ALTER FUNCTION public.get_operational_analytics(UUID, DATE, DATE) SET search_path = public;
ALTER FUNCTION public.get_realtime_metrics(UUID) SET search_path = public;
ALTER FUNCTION public.get_financial_analytics(UUID, DATE, DATE) SET search_path = public;
ALTER FUNCTION public.get_customer_analytics(UUID, DATE, DATE) SET search_path = public;
ALTER FUNCTION public.export_analytics_data(UUID, TEXT, DATE, DATE) SET search_path = public;
ALTER FUNCTION public.refresh_cafe_daily_metrics() SET search_path = public;
ALTER FUNCTION public.generate_table_qr_code(UUID, UUID) SET search_path = public;
ALTER FUNCTION public.split_bill(UUID, TEXT, JSONB, UUID) SET search_path = public;
ALTER FUNCTION public.start_order_timer(UUID, INTEGER) SET search_path = public;
ALTER FUNCTION public.pause_order_timer(UUID) SET search_path = public;
ALTER FUNCTION public.resume_order_timer(UUID) SET search_path = public;
ALTER FUNCTION public.get_order_timer_status(UUID) SET search_path = public;
ALTER FUNCTION public.record_staff_performance_snapshot(UUID, UUID) SET search_path = public;
ALTER FUNCTION public.get_staff_leaderboard(UUID, INTEGER) SET search_path = public;
ALTER FUNCTION public.refresh_cafe_analytics() SET search_path = public;
ALTER FUNCTION public.adjust_loyalty_points(UUID, UUID, INTEGER, TEXT) SET search_path = public;
ALTER FUNCTION public.debug_owner_analytics(UUID) SET search_path = public;
ALTER FUNCTION public.get_site_url() SET search_path = public;

-- Tier 2: Non-SECURITY DEFINER functions (3)
ALTER FUNCTION public.check_rate_limit(UUID, UUID, INTERVAL, INTEGER) SET search_path = public;
ALTER FUNCTION public.calculate_staff_efficiency_score(INTEGER, NUMERIC, NUMERIC) SET search_path = public;

-- Note: update_updated_at_column() is a trigger function with no parameters
-- and appears in multiple migrations. ALTER FUNCTION with no args works:
ALTER FUNCTION public.update_updated_at_column() SET search_path = public;

-- ============================================================
-- SECTION 6: ADD AUTH GUARDS TO FUNCTIONS WITHOUT THEM (formerly Section 7)
-- ============================================================
-- These SECURITY DEFINER functions have NO auth.uid() check,
-- meaning anon could call them directly. Adding guards as defense-in-depth
-- (the blanket REVOKE in Section 5 already blocks anon, but guards are
-- good practice in case grants are accidentally restored).

-- 7A. update_table_status
CREATE OR REPLACE FUNCTION public.update_table_status(
  _table_id UUID,
  _status public.table_status,
  _order_id UUID DEFAULT NULL,
  _booking_id UUID DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _updated_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  UPDATE public.tables
  SET status = _status, current_order_id = _order_id, current_booking_id = _booking_id, updated_at = now()
  WHERE id = _table_id
  RETURNING id INTO _updated_id;
  RETURN _updated_id;
END;
$$;

-- 7B. add_to_waitlist
CREATE OR REPLACE FUNCTION public.add_to_waitlist(
  _cafe_id UUID,
  _customer_user_id UUID,
  _customer_name TEXT,
  _customer_phone TEXT,
  _booking_date DATE,
  _booking_time TEXT,
  _persons INTEGER,
  _notes TEXT DEFAULT NULL,
  _special_requests TEXT DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _booking_id UUID;
  _waitlist_position INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT COALESCE(MAX(waitlist_position), 0) + 1 INTO _waitlist_position
  FROM public.bookings WHERE cafe_id = _cafe_id AND booking_date = _booking_date AND booking_time = _booking_time AND status = 'waitlisted';
  INSERT INTO public.bookings (cafe_id, customer_user_id, customer_name, customer_phone, booking_date, booking_time, persons, notes, status, waitlist_position)
  VALUES (_cafe_id, _customer_user_id, _customer_name, _customer_phone, _booking_date, _booking_time, _persons, _notes, 'waitlisted', _waitlist_position)
  RETURNING id INTO _booking_id;
  RETURN _booking_id;
END;
$$;

-- 7C. generate_table_qr_code
CREATE OR REPLACE FUNCTION public.generate_table_qr_code(
  table_id UUID,
  cafe_id UUID
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _qr_data TEXT;
  _site_url TEXT;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  _site_url := public.get_site_url();
  _qr_data := _site_url || '/cafe/' || cafe_id::text || '?table=' || table_id::text;
  UPDATE public.tables SET qr_code_url = _qr_data, updated_at = now() WHERE id = table_id;
  RETURN _qr_data;
END;
$$;

-- 7D. set_staff_break
CREATE OR REPLACE FUNCTION public.set_staff_break(
  _on_break BOOLEAN
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  UPDATE public.cafe_staff SET on_break = _on_break, updated_at = now()
  WHERE user_id = auth.uid() AND status = 'active';
END;
$$;

-- 7E. open_cash_drawer
CREATE OR REPLACE FUNCTION public.open_cash_drawer(
  _cafe_id UUID,
  _opening_amount NUMERIC(10,2),
  _staff_user_id UUID DEFAULT NULL,
  _notes TEXT DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _txn_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  INSERT INTO public.cash_drawer_transactions (cafe_id, transaction_type, amount, created_by, notes)
  VALUES (_cafe_id, 'open', _opening_amount, COALESCE(_staff_user_id, auth.uid()), _notes)
  RETURNING id INTO _txn_id;
  RETURN _txn_id;
END;
$$;

-- 7F. close_cash_drawer
CREATE OR REPLACE FUNCTION public.close_cash_drawer(
  _cafe_id UUID,
  _closing_amount NUMERIC(10,2),
  _staff_user_id UUID DEFAULT NULL,
  _notes TEXT DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _txn_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  INSERT INTO public.cash_drawer_transactions (cafe_id, transaction_type, amount, created_by, notes)
  VALUES (_cafe_id, 'close', _closing_amount, COALESCE(_staff_user_id, auth.uid()), _notes)
  RETURNING id INTO _txn_id;
  RETURN _txn_id;
END;
$$;

-- 7G. create_operational_alert
CREATE OR REPLACE FUNCTION public.create_operational_alert(
  _cafe_id UUID,
  _alert_type VARCHAR(50),
  _severity VARCHAR(20),
  _title VARCHAR(200),
  _description TEXT DEFAULT NULL,
  _metadata JSONB DEFAULT '{}'
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _alert_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  INSERT INTO public.operational_alerts (cafe_id, alert_type, severity, title, description, metadata)
  VALUES (_cafe_id, _alert_type, _severity, _title, _description, _metadata)
  RETURNING id INTO _alert_id;
  RETURN _alert_id;
END;
$$;

-- 7H. resolve_operational_alert
CREATE OR REPLACE FUNCTION public.resolve_operational_alert(
  _alert_id UUID,
  _resolved_by UUID DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  UPDATE public.operational_alerts
  SET resolved = TRUE, resolved_at = now(), resolved_by = COALESCE(_resolved_by, auth.uid())
  WHERE id = _alert_id;
  RETURN FOUND;
END;
$$;

-- 7I. merge_guest_into_user
CREATE OR REPLACE FUNCTION public.merge_guest_into_user(
  _new_user_id UUID,
  _email TEXT,
  _phone TEXT
) RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _guest RECORD;
  _moved INT := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF _new_user_id IS NULL THEN RETURN 0; END IF;
  FOR _guest IN
    SELECT user_id FROM public.profiles
    WHERE is_guest = true
      AND user_id <> _new_user_id
      AND ((_email IS NOT NULL AND email = _email)
        OR (_phone IS NOT NULL AND phone = _phone))
  LOOP
    UPDATE public.orders SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    UPDATE public.bookings SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    UPDATE public.loyalty_transactions SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    UPDATE public.reward_redemptions SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    UPDATE public.loyalty_memberships SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    DELETE FROM public.profiles WHERE user_id = _guest.user_id;
    _moved := _moved + 1;
  END LOOP;
  RETURN _moved;
END;
$$;

-- 7J. log_security_event
CREATE OR REPLACE FUNCTION public.log_security_event(
  p_event_type TEXT,
  p_details JSONB DEFAULT NULL,
  p_ip_address INET DEFAULT NULL,
  p_user_agent TEXT DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  INSERT INTO public.security_audit_log (event_type, user_id, cafe_id, details, ip_address, user_agent)
  VALUES (p_event_type, auth.uid(), NULL, p_details, p_ip_address, p_user_agent);
END;
$$;

-- ============================================================
-- SECTION 7: BLANKET REVOKE ANON EXECUTE + SELECTIVE GRANTS
-- ============================================================
-- This MUST be the last section. If placed before CREATE OR REPLACE
-- FUNCTION statements, Supabase's ALTER DEFAULT PRIVILEGES re-grants
-- EXECUTE to anon on every newly-created function.

-- Revoke EXECUTE on ALL public functions from anon.
-- This closes the door on ~70 SECURITY DEFINER functions that inherited
-- anon access from Supabase's default privileges.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon;

-- Re-grant anon EXECUTE ONLY on intentionally public functions:
GRANT EXECUTE ON FUNCTION public.discover_cafes() TO anon;
GRANT EXECUTE ON FUNCTION public.get_public_cafe_info(UUID) TO anon;
GRANT EXECUTE ON FUNCTION public.get_site_url() TO anon;
GRANT EXECUTE ON FUNCTION public.get_available_tables(UUID, INTEGER, DATE, TIME) TO anon;
GRANT EXECUTE ON FUNCTION public.kds_pair_device_v2(TEXT, TEXT, TEXT, TEXT) TO anon;
GRANT EXECUTE ON FUNCTION public.kds_pair_device_v3(TEXT, TEXT, TEXT, TEXT, TEXT) TO anon;

-- ============================================================
-- END OF MIGRATION
-- ============================================================

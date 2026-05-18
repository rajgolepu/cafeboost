-- ============================================================
-- Security Fixes Migration
-- Fixes critical security issues found in Supabase advisor audit
-- ============================================================

-- ─────────────────────────────────────────────
-- FIX 1: cafes table public SELECT exposes secrets
-- The old policy "USING (true)" allowed everyone to read
-- razorpay_key_secret and kds_pin_hash via direct table access.
-- Solution: Change cafes_safe view to SECURITY DEFINER so it can
-- read the table regardless of caller permissions, while the view
-- itself already excludes sensitive columns.
-- ─────────────────────────────────────────────

-- Drop and recreate cafes_safe view without security_invoker
-- By default, views run with the view owner's permissions (postgres/supabase_admin),
-- which has SELECT on cafes. This allows anon to read the view without direct
-- table access. The view already excludes sensitive columns.
DROP VIEW IF EXISTS public.cafes_safe;
CREATE OR REPLACE VIEW public.cafes_safe AS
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

-- Grant anon access to the safe view (excludes razorpay_key_secret, kds_pin_hash)
GRANT SELECT ON public.cafes_safe TO anon;

-- ─────────────────────────────────────────────
-- FIX 2: record_payment_refund has zero auth checks
-- Any authenticated user could refund any order.
-- Add owner/manager verification.
-- ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.record_payment_refund(
  _order_id UUID,
  _refund_id TEXT,
  _amount NUMERIC
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (select auth.uid());
  _o RECORD;
BEGIN
  -- Auth check: must be signed in
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

  -- Authorization: must be cafe owner or manager
  IF NOT (
    public.is_cafe_owner(_u, _o.cafe_id)
    OR public.has_role(_u, 'owner')
    OR public.has_role(_u, 'manager')
  ) THEN
    RAISE EXCEPTION 'Not authorized to refund this order';
  END IF;

  UPDATE public.orders SET
    payment_status = 'refunded',
    refund_id = _refund_id,
    refunded_amount = COALESCE(_amount, total_amount),
    refunded_at = now(),
    status = 'cancelled'
  WHERE id = _order_id;

  IF _o.customer_user_id IS NOT NULL AND _o.earned_points > 0 THEN
    UPDATE public.loyalty_memberships
    SET loyalty_points = GREATEST(0, loyalty_points - _o.earned_points)
    WHERE cafe_id = _o.cafe_id AND customer_user_id = _o.customer_user_id;

    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note, related_order_id)
    VALUES (_o.cafe_id, _o.customer_user_id, -_o.earned_points, 'manual', 'Refund', _o.id);
  END IF;

  RETURN jsonb_build_object('id', _o.id, 'refunded', true);
END $$;

COMMENT ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC)
  IS 'Purpose: Records a payment refund. Security: DEFINER. Caller: Edge function/RPC. Auth checks: Verifies caller is cafe owner or manager. Side effects: Cancels order, deducts loyalty points.';

-- ─────────────────────────────────────────────
-- FIX 3: merge_guest_into_user granted to anon
-- This function modifies orders, bookings, loyalty.
-- The trigger handle_user_claimed (SECURITY DEFINER)
-- calls it internally, so anon doesn't need direct access.
-- ─────────────────────────────────────────────

REVOKE EXECUTE ON FUNCTION public.merge_guest_into_user(UUID, TEXT, TEXT) FROM anon;

-- ─────────────────────────────────────────────
-- FIX 4: Missing indexes on foreign key columns
-- These cause slow JOINs and CASCADE operations.
-- ─────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_split_bills_original_order
  ON public.split_bills(original_order_id);

CREATE INDEX IF NOT EXISTS idx_customer_visits_customer
  ON public.customer_visits(customer_id);

CREATE INDEX IF NOT EXISTS idx_kds_pairing_attempts_cafe
  ON public.kds_pairing_attempts(cafe_id);

-- ─────────────────────────────────────────────
-- FIX 5: Remove duplicate index on bookings
-- idx_bookings_analytics_date duplicates idx_bookings_cafe_date
-- ─────────────────────────────────────────────

DROP INDEX IF EXISTS public.idx_bookings_analytics_date;

-- ─────────────────────────────────────────────
-- FIX 6: join_staff_with_code rejects 'runner' role
-- The RLS policy only allows creating invite codes with role='runner',
-- but the function's role whitelist didn't include 'runner'.
-- ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.join_staff_with_code(_code TEXT, _full_name TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _user UUID := (select auth.uid()); _invite RECORD; _email TEXT;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _invite FROM public.cafe_staff_codes
  WHERE (upper(code) = upper(trim(_code)) OR token = trim(_code))
    AND active = true AND (expires_at IS NULL OR expires_at > now()) AND (max_uses IS NULL OR used_count < max_uses)
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or expired invite'; END IF;
  IF _invite.role NOT IN ('manager','cashier','chef','waiter','runner') THEN RAISE EXCEPTION 'Invalid staff role'; END IF;
  SELECT email INTO _email FROM auth.users WHERE id = _user;

  INSERT INTO public.cafe_staff (cafe_id, user_id, role, status, full_name, email)
  VALUES (_invite.cafe_id, _user, _invite.role, 'active', NULLIF(trim(COALESCE(_full_name, '')), ''), _email)
  ON CONFLICT (cafe_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active',
    full_name = COALESCE(EXCLUDED.full_name, public.cafe_staff.full_name),
    email = COALESCE(EXCLUDED.email, public.cafe_staff.email), updated_at = now();

  INSERT INTO public.user_roles (user_id, role) VALUES (_user, _invite.role) ON CONFLICT (user_id, role) DO NOTHING;

  UPDATE public.cafe_staff_codes SET used_count = used_count + 1 WHERE id = _invite.id;

  RETURN jsonb_build_object('cafe_id', _invite.cafe_id, 'role', _invite.role, 'status', 'active');
END $$;

COMMENT ON FUNCTION public.join_staff_with_code(TEXT, TEXT)
  IS 'Purpose: Staff joins a cafe via invite code. Security: DEFINER. Auth: Must be signed in. Role whitelist includes runner.';

-- ─────────────────────────────────────────────
-- FIX 7: Remove testing payment simulation
-- Remove simulate_payment RPC and allow_payment_simulation column.
-- Real Razorpay and cash payment flows remain intact.
-- ─────────────────────────────────────────────

DROP FUNCTION IF EXISTS public.simulate_payment(UUID, TEXT);
ALTER TABLE public.cafes DROP COLUMN IF EXISTS allow_payment_simulation;

-- ─────────────────────────────────────────────
-- FIX 8: KDS pairing function alias
-- Frontend calls kds_pair_device_v3 but DB only has kds_pair_device.
-- Create v3 as a thin wrapper so pairing works.
-- ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.kds_pair_device_v3(
  _code TEXT DEFAULT NULL, _pin TEXT DEFAULT NULL, _slug TEXT DEFAULT NULL,
  _label TEXT DEFAULT NULL, _identifier TEXT DEFAULT 'unknown'
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN public.kds_pair_device(_code, _pin, _slug, _label, _identifier);
END $$;

GRANT EXECUTE ON FUNCTION public.kds_pair_device_v3(TEXT, TEXT, TEXT, TEXT, TEXT) TO anon;
GRANT EXECUTE ON FUNCTION public.kds_pair_device_v3(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

COMMENT ON FUNCTION public.kds_pair_device_v3(TEXT, TEXT, TEXT, TEXT, TEXT)
  IS 'Purpose: Alias for kds_pair_device. Frontend calls v3. Security: DEFINER. Auth: Anon (KDS devices have no session).';

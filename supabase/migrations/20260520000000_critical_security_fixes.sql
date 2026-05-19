-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260520000000_critical_security_fixes.sql
--
-- Fixes four critical security issues identified in the 2026-05-19 audit:
--
--   1. cafes base table publicly readable, exposing razorpay_key_secret
--      and kds_pin_hash via direct anon SELECT.
--   2. handle_new_user trusted client-supplied raw_user_meta_data.role,
--      enabling role escalation (including super_admin) at signup.
--   3. record_payment_refund accepted *global* owner/manager role as
--      authorisation, allowing cross-tenant refund of any cafe's orders.
--   4. orders and bookings allowed direct client INSERT, bypassing the
--      atomic RPCs (place_order_and_update_loyalty, create_booking_atomic)
--      that enforce loyalty, rate limits, and slot/table conflict checks.
--
-- Frontend changes (separate commit) migrate customer-facing reads from
-- public.cafes to public.cafes_safe and replace the owner-signup metadata
-- role with a call to public.become_cafe_owner() after cafe creation.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────
-- FIX 1: Lock down cafes table; expose only cafes_safe to customers
-- ─────────────────────────────────────────────────────────────────────

-- Drop the public read policy that exposed secret columns.
DROP POLICY IF EXISTS "Public read onboarded cafes" ON public.cafes;

-- booking_duration_minutes was used by the customer booking flow but
-- never had its own migration — it was added out-of-band to local /
-- staging DBs. Define it here (idempotent) so cafes_safe can include it
-- in any environment.
ALTER TABLE public.cafes
  ADD COLUMN IF NOT EXISTS booking_duration_minutes INTEGER NOT NULL DEFAULT 90;

-- Recreate cafes_safe to include booking_duration_minutes (used by Book.tsx)
-- and explicitly exclude every secret column. View runs as owner so
-- callers don't need direct SELECT on cafes.
DROP VIEW IF EXISTS public.cafes_safe;
CREATE VIEW public.cafes_safe AS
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
  staff_runner_enabled, kds_enabled, booking_duration_minutes
FROM public.cafes;

COMMENT ON VIEW public.cafes_safe IS
  'Public-safe projection of public.cafes. Excludes razorpay_key_secret, '
  'kds_pin_hash, and any other secret columns. Granted to anon and '
  'authenticated; the base cafes table is not directly readable by '
  'non-owner clients.';

-- Revoke any prior direct grants on cafes from public roles. RLS still
-- allows cafe owners and super_admins to access their rows via the
-- "Owner manage own cafe" and "Super admin all cafes" policies.
REVOKE ALL ON TABLE public.cafes FROM anon;
-- Authenticated users keep table-level privileges so cafe owners can
-- INSERT/UPDATE their own cafe (RLS still gates per-row access). We
-- only revoke from anon — anon must use cafes_safe.

GRANT SELECT ON public.cafes_safe TO anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- FIX 2: handle_new_user must not trust client-supplied role
-- ─────────────────────────────────────────────────────────────────────
-- Before: _role := COALESCE(raw_user_meta_data->>'role', 'customer')
--         which let attackers sign up with role='super_admin'.
-- After:  every new auth user gets role='customer'. Owner promotion
--         happens via public.become_cafe_owner() (defined below) after
--         the user has actually inserted a cafe row owned by themselves.
--         Staff promotion continues via public.join_staff_with_code().
--         super_admin can only be assigned by another super_admin or
--         out-of-band (scripts/bootstrap_super_admin.sql).
-- ─────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _is_guest BOOLEAN;
BEGIN
  _is_guest := COALESCE(NEW.is_anonymous, (NEW.raw_user_meta_data->>'is_anonymous')::BOOLEAN, false);

  -- Always default to 'customer'. Privileged roles must be assigned by
  -- trusted RPCs (become_cafe_owner, join_staff_with_code) or bootstrap
  -- scripts running as service_role. We deliberately ignore any role
  -- value supplied via raw_user_meta_data or raw_app_meta_data here.
  INSERT INTO public.profiles (id, user_id, role, full_name, email, phone, birthday, is_guest)
  VALUES (
    NEW.id, NEW.id, 'customer'::public.app_role,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    NEW.email,
    NEW.raw_user_meta_data->>'phone',
    NULLIF(NEW.raw_user_meta_data->>'birthday','')::DATE,
    _is_guest
  )
  ON CONFLICT (user_id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    email = EXCLUDED.email,
    is_guest = EXCLUDED.is_guest;
    -- NOTE: we do NOT update role on conflict — once promoted by an RPC,
    -- a re-signup attempt with metadata cannot demote/escalate the role.

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'customer'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  RETURN NEW;
END $$;

COMMENT ON FUNCTION public.handle_new_user() IS
  'Trigger: creates profile + user_roles row for new auth users. Always '
  'assigns role=customer; ignores client-supplied role metadata. Privileged '
  'roles (owner, manager, etc.) must be granted via trusted RPCs.';

-- become_cafe_owner: caller must own at least one cafe (i.e. has already
-- inserted a row into public.cafes with owner_user_id = auth.uid()). On
-- success, adds the 'owner' role to user_roles and updates profiles.role.
-- This is the single supported path for self-serve owner onboarding.
CREATE OR REPLACE FUNCTION public.become_cafe_owner()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _cafe_id UUID;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  -- Caller must already own at least one cafe row.
  SELECT id INTO _cafe_id
  FROM public.cafes
  WHERE owner_user_id = _u
  ORDER BY created_at ASC
  LIMIT 1;

  IF _cafe_id IS NULL THEN
    RAISE EXCEPTION 'You must create a cafe before claiming owner role';
  END IF;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (_u, 'owner'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  UPDATE public.profiles SET role = 'owner'::public.app_role
  WHERE user_id = _u AND role = 'customer'::public.app_role;

  RETURN jsonb_build_object('user_id', _u, 'cafe_id', _cafe_id, 'role', 'owner');
END $$;

COMMENT ON FUNCTION public.become_cafe_owner() IS
  'Self-promotes the calling authenticated user to the owner role, '
  'provided they have already inserted a cafe row owned by themselves. '
  'Replaces the unsafe pattern of trusting raw_user_meta_data.role at signup.';

REVOKE EXECUTE ON FUNCTION public.become_cafe_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.become_cafe_owner() TO authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- FIX 3: record_payment_refund must be cafe-scoped only
-- ─────────────────────────────────────────────────────────────────────
-- Before, the auth check was:
--   is_cafe_owner(_u, cafe_id) OR has_role(_u, 'owner') OR has_role(_u, 'manager')
-- The two has_role checks are GLOBAL (not cafe-scoped), so any cafe owner
-- anywhere could refund any other cafe's order. This fix removes the
-- global checks. Managers must be cafe-scoped via has_cafe_staff_role.
-- ─────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.record_payment_refund(
  _order_id UUID,
  _refund_id TEXT,
  _amount NUMERIC
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _o RECORD;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

  -- Cafe-scoped authorisation only. The webhook path runs as
  -- service_role and bypasses this check; that's intentional.
  IF NOT (
    public.is_cafe_owner(_u, _o.cafe_id)
    OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager'::public.app_role)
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

COMMENT ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC) IS
  'Records a payment refund. Authorisation is strictly cafe-scoped: '
  'caller must be the cafe owner or a manager assigned to that cafe. '
  'Service-role callers (webhook) bypass via SECURITY DEFINER.';

-- ─────────────────────────────────────────────────────────────────────
-- FIX 4: Force orders and bookings through atomic RPCs only
-- ─────────────────────────────────────────────────────────────────────
-- Customers must not bypass place_order_and_update_loyalty (loyalty +
-- rate-limit) or create_booking_atomic (table conflict / overlap check).
--
-- After this migration:
--   orders:   customer SELECT only; staff/owner full access.
--             INSERTs go through place_order_and_update_loyalty (DEFINER).
--   bookings: customer SELECT + UPDATE own row only (so cancel/edit
--             flows still work); staff/owner full access.
--             INSERTs go through create_booking_atomic / add_to_waitlist.
-- ─────────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS "Customer place orders" ON public.orders;
-- "Customer own orders" SELECT policy is preserved (customers still read
-- their own orders). No customer INSERT / UPDATE / DELETE on the base
-- table; place_order_and_update_loyalty is the only path.

DROP POLICY IF EXISTS "Customer own bookings" ON public.bookings;
CREATE POLICY "Customer read own bookings" ON public.bookings
  FOR SELECT USING (customer_user_id = (SELECT auth.uid()));
CREATE POLICY "Customer update own bookings" ON public.bookings
  FOR UPDATE USING (customer_user_id = (SELECT auth.uid()))
  WITH CHECK (customer_user_id = (SELECT auth.uid()));
-- No customer INSERT — must use create_booking_atomic / add_to_waitlist.

COMMIT;

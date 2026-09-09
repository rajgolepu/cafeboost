-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260905030000_function_acl_crash_safety.sql
--
-- P0 SECURITY FIX (discovered 2026-09-05 during phone-OTP work).
--
-- The bundled Supabase Postgres 17.6 build (aarch64) SEGFAULTS the whole
-- cluster when a session whose role has NO entry in a function's proacl
-- executes that function. The normal "permission denied" error path never
-- runs — the backend dies, Postgres restarts into recovery, and every
-- open connection in the platform (customer PWA, owner dashboards, KDS
-- tablets, PostgREST, realtime) is dropped.
--
-- Reproduced deterministically, several shapes:
--   set role anon;          select public.merge_guest_into_user(...);     → SIGSEGV
--   set role authenticated; select public.otp_crash_probe_def();          → SIGSEGV
--   POST /rest/v1/rpc/record_payment_capture (anon key, the production
--   path through PostgREST with correct arg names)                       → SIGSEGV
--   POST /rest/v1/rpc/sweep_subscription_lifecycle (anon key)            → SIGSEGV
-- While anon WITH a granted entry (kds_pair_device) or with the role
-- present in proacl (revoke-from-public shape) executes and is rejected
-- normally — zero crashes.
--
-- Impact BEFORE this fix: any internet visitor could crash the entire
-- database with ONE unauthenticated request naming any revoked function
-- — payment-capture, refund claims, the subscription sweep, guest-merge.
-- A trivial full-platform DoS, reachable since the audit migrations
-- (20260905000000) introduced REVOKE-only hardening.
--
-- Fix strategy (the same pattern the baseline already uses for
-- kds_pair_device): GRANT EXECUTE to anon/authenticated so the ACL check
-- resolves normally, and guard the BODY against unauthorised callers.
--   - claim_refund_amount, record_payment_capture: bodies already guard
--     (request.jwt.claim.role / ownership checks) — grants only.
--   - release_refund_claim, sweep_subscription_lifecycle,
--     merge_guest_into_user: guards added here.
-- Trigger-only functions (handle_new_user, handle_user_claimed,
-- set_updated_at, notify_owner_*) take trigger args, are not in
-- PostgREST's schema cache and 404 harmlessly — left revoked (verified).
--
-- NOTE: the segfault itself is a Postgres build bug (aarch64), not a
-- schema error — report/upgrade separately (see docs). The guards are
-- kept regardless: correct defense-in-depth, version-independent.
--
-- GOTCHA for every future migration: NEVER ship a REVOKE-only function.
-- PostgREST exposes /rest/v1/rpc/<name> to anon; the crash-safe shape is
-- GRANT EXECUTE to anon, authenticated (+ service_role) with an in-body
-- guard. See AGENTS.md conventions.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────
-- 1. NULL-unsafe service-role checks (found while fixing the crash bug)
--
--    claim_refund_amount / record_payment_refund computed
--      _is_service := current_setting('request.jwt.claim.role') = 'service_role'
--    With the NEW publishable keys (sb_publishable_*, not JWTs) an anon
--    request carries NO claims → the setting is NULL → _is_service is
--    NULL → "IF _u IS NULL AND NOT _is_service" is NULL → skipped, and
--    so is the ownership branch: an anonymous request could CLAIM and
--    FINALISE refunds on any paid order (reproduced live: an anon curl
--    claimed ₹100 on a paid order). COALESCE makes NULL mean "not
--    service", which restores the intended guard. Also moved the
--    service check BEFORE row access for depth (the ownership branch
--    for signed-in owner/manager callers is kept intact).
-- ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.claim_refund_amount(_order_id UUID, _amount NUMERIC DEFAULT NULL::NUMERIC)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _o RECORD;
  _is_service BOOLEAN := COALESCE(current_setting('request.jwt.claim.role', true), current_setting('role', true)) = 'service_role';
  _claim NUMERIC;
BEGIN
  IF _u IS NULL AND NOT _is_service THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;

  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

  IF NOT _is_service THEN
    IF NOT (
      public.is_cafe_owner(_u, _o.cafe_id)
      OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager'::public.app_role)
    ) THEN
      RAISE EXCEPTION 'Not authorized to refund this order';
    END IF;
  END IF;

  IF _o.payment_status = 'refunded' THEN
    RAISE EXCEPTION 'Already refunded';
  END IF;
  IF _o.razorpay_payment_id IS NULL THEN
    RAISE EXCEPTION 'No Razorpay payment to refund';
  END IF;

  -- Default claim: whatever remains. Reject zero/negative claims.
  _claim := COALESCE(_amount, _o.total_amount - COALESCE(_o.refunded_amount, 0));
  IF _claim IS NULL OR _claim <= 0 THEN
    RAISE EXCEPTION 'Nothing left to refund on this order';
  END IF;
  -- Cumulative cap under the lock — this is the check the old flow made
  -- too late (after reading, before Razorpay, with no lock).
  IF COALESCE(_o.refunded_amount, 0) + _claim > _o.total_amount + 0.01 THEN
    RAISE EXCEPTION 'Refund total would exceed order total';
  END IF;

  -- Reserve immediately so concurrent claims see the new total.
  UPDATE public.orders
  SET refunded_amount = COALESCE(refunded_amount, 0) + _claim
  WHERE id = _order_id;

  RETURN jsonb_build_object('id', _o.id, 'claim_amount', _claim, 'payment_id', _o.razorpay_payment_id);
END $$;

COMMENT ON FUNCTION public.claim_refund_amount(UUID, NUMERIC) IS
  'Purpose: Atomically claim (reserve) a refund amount on an order before calling Razorpay; owner/manager or service-role callers.
   Security: DEFINER, NULL-safe service-role check + ownership branch. Crash-safe ACL (grant+guard) — see 20260905030000 header.';

CREATE OR REPLACE FUNCTION public.record_payment_refund(_order_id UUID, _refund_id TEXT, _amount NUMERIC)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _o RECORD;
  _is_service BOOLEAN := COALESCE(current_setting('request.jwt.claim.role', true), current_setting('role', true)) = 'service_role';
  _new_total NUMERIC;
  _fully_refunded BOOLEAN;
BEGIN
  IF _u IS NULL AND NOT _is_service THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;

  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

  IF NOT _is_service THEN
    IF NOT (
      public.is_cafe_owner(_u, _o.cafe_id)
      OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager'::public.app_role)
    ) THEN
      RAISE EXCEPTION 'Not authorized to refund this order';
    END IF;
  END IF;

  -- The claim already reserved this amount; keep the reservation as the new
  -- total (idempotent on retry — re-finalising the same refund does not grow
  -- the total because the reservation is already included).
  _new_total := LEAST(_o.total_amount, COALESCE(_o.refunded_amount, 0));
  _fully_refunded := _new_total >= _o.total_amount - 0.01;

  UPDATE public.orders SET
    payment_status = CASE WHEN _fully_refunded THEN 'refunded'::public.payment_status ELSE payment_status END,
    refund_id = COALESCE(_refund_id, refund_id),
    refunded_amount = _new_total,
    refunded_at = now(),
    refunded_by = COALESCE(_u, refunded_by),
    status = CASE WHEN _fully_refunded THEN 'cancelled'::public.order_status ELSE status END
  WHERE id = _order_id;

  RETURN jsonb_build_object('id', _o.id, 'refunded', _fully_refunded, 'refunded_amount', _new_total);
END $$;

COMMENT ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC) IS
  'Purpose: Finalise a refund after Razorpay succeeds (sets refunded state under the row lock).
   Security: DEFINER, NULL-safe service-role check + owner/manager ownership branch.';

-- ─────────────────────────────────────────────────────────
-- 3. release_refund_claim — money path, edge-function-only
--    (razorpay-refund calls this on its failure path to unreserve funds)
-- ─────────────────────────────────────────────────────────


CREATE OR REPLACE FUNCTION public.release_refund_claim(_order_id UUID, _amount NUMERIC)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _o RECORD;
BEGIN
  -- Guard BEFORE any table access (see migration header).
  IF current_setting('role', true) <> 'service_role' THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF COALESCE(_o.refunded_amount, 0) < _amount - 0.01 THEN
    RAISE EXCEPTION 'Claim amount exceeds current reservation';
  END IF;
  UPDATE public.orders
  SET refunded_amount = COALESCE(refunded_amount, 0) - _amount
  WHERE id = _order_id;
END $$;

COMMENT ON FUNCTION public.release_refund_claim(UUID, NUMERIC) IS
  'Purpose: Unreserve refund funds when a Razorpay refund fails (called only by the razorpay-refund edge function).
   Security: DEFINER, service-role-only via in-body guard (crash-safe ACL — see 20260905030000 header).';

-- ─────────────────────────────────────────────────────────
-- 4. sweep_subscription_lifecycle — pg_cron (internal) or
--    service-role maintenance calls only
-- ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.sweep_subscription_lifecycle()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _count INTEGER;
BEGIN
  -- Guard BEFORE any table access. Admits service_role (edge/maintenance)
  -- and role='none' (pg_cron scheduler / DBA sessions). PostgREST sessions
  -- always carry role anon/authenticated → rejected.
  IF current_setting('role', true) NOT IN ('service_role', 'none') THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Expired trials -> past_due. The functional gate (can_accept_orders)
  -- already checked trial_end_at directly; this keeps the status column
  -- truthful for the UI and for owner communication.
  WITH expired AS (
    UPDATE public.cafe_subscriptions
    SET status = 'past_due', past_due_since = COALESCE(past_due_since, now()), updated_at = now()
    WHERE status = 'trialing' AND trial_ends_at IS NOT NULL AND trial_ends_at < now()
    RETURNING cafe_id, past_due_since
  )
  SELECT COUNT(*) INTO _count FROM expired;

  -- Dunning: notify owners whose subscription just entered past_due within
  -- the last hour (the sweep is hourly, so this fires exactly once).
  INSERT INTO public.notifications (cafe_id, owner_user_id, kind, title, body)
  SELECT s.cafe_id, c.owner_user_id, 'billing', 'Payment failed — action needed',
    'Your CafeBoost subscription payment failed and orders are paused. Update your payment method from Billing to resume.'
  FROM public.cafe_subscriptions s
  JOIN public.cafes c ON c.id = s.cafe_id
  WHERE s.status = 'past_due'
    AND s.past_due_since > now() - INTERVAL '1 hour'
    AND NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.cafe_id = s.cafe_id AND n.kind = 'billing'
        AND n.created_at > s.past_due_since - INTERVAL '1 hour'
    );

  RETURN _count;
END $$;

COMMENT ON FUNCTION public.sweep_subscription_lifecycle() IS
  'Purpose: Hourly subscription lifecycle sweep (expired trials to past_due + dunning notifications). Called by pg_cron (role=none) or service-role maintenance.
   Security: DEFINER, in-body guard admits service_role/none only (crash-safe ACL).';

-- ─────────────────────────────────────────────────────────
-- 5. merge_guest_into_user — auth trigger (internal) or
--    service-role flows only. This moves orders/loyalty between
--    accounts: NEVER expose to anon/authenticated callers.
-- ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.merge_guest_into_user(_new_user_id UUID, _email TEXT, _phone TEXT)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _guest RECORD; _moved INT := 0;
BEGIN
  -- Guard BEFORE any table access. Admits service_role and role='none'
  -- (the handle_user_claimed trigger runs as the table owner).
  IF current_setting('role', true) NOT IN ('service_role', 'none') THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF _new_user_id IS NULL THEN RETURN 0; END IF;
  FOR _guest IN SELECT user_id FROM public.profiles WHERE is_guest = true AND user_id <> _new_user_id
    AND ((_email IS NOT NULL AND email = _email) OR (_phone IS NOT NULL AND phone = _phone))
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
END $$;

COMMENT ON FUNCTION public.merge_guest_into_user(UUID, TEXT, TEXT) IS
  'Purpose: Merges guest orders/bookings/loyalty into a newly claimed auth account based on matching email/phone.
   Security: DEFINER. In-body guard admits only service_role and internal trigger callers (role=none). An ACL revoke alone would segfault the bundled Postgres build when anon hits it via PostgREST (see 20260905030000 header).';

-- ─────────────────────────────────────────────────────────
-- 6. Crash-safe grants
--
-- All five RPC-reachable functions now REJECT anon/authenticated inside
-- their bodies, so granting the roles here only removes the crash path;
-- it grants nothing the guards don't already deny.
-- ─────────────────────────────────────────────────────────

REVOKE EXECUTE ON FUNCTION public.claim_refund_amount(UUID, NUMERIC) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.claim_refund_amount(UUID, NUMERIC) TO anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.record_payment_capture(UUID, TEXT, TEXT, TEXT, TEXT, BIGINT) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.record_payment_capture(UUID, TEXT, TEXT, TEXT, TEXT, BIGINT) TO anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC) TO anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.release_refund_claim(UUID, NUMERIC) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.release_refund_claim(UUID, NUMERIC) TO anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.sweep_subscription_lifecycle() FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.sweep_subscription_lifecycle() TO anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.merge_guest_into_user(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.merge_guest_into_user(UUID, TEXT, TEXT) TO anon, authenticated, service_role;

COMMIT;

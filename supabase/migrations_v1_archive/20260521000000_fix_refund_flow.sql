-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260521000000_fix_refund_flow.sql
-- Severity: CRITICAL — fixes broken refund flow + loyalty double-deduction
--
-- Problem 1: record_payment_refund rejects service_role callers.
--   Line 188 of 20260520000000: IF _u IS NULL THEN RAISE EXCEPTION.
--   auth.uid() returns NULL for service_role, so the webhook (razorpay-webhook)
--   and edge function (razorpay-refund) always fail with "Not signed in".
--
-- Problem 2: record_payment_refund double-deducts loyalty.
--   Lines 203 + 210-216: Sets payment_status='refunded' (fires trigger which
--   deducts points) AND has inline deduction code. Points deducted twice.
--
-- Problem 3: finalize_order_refund doesn't set payment_status='refunded'.
--   Lines 586-587: Updates refunded_amount/refunded_at but NOT payment_status.
--   Analytics miss these refunds. Trigger doesn't fire.
--
-- Problem 4: finalize_order_refund has inline loyalty deduction.
--   Lines 588-592: Manual deduction that should use the trigger instead.
--
-- Fix:
--   1. Rewrite record_payment_refund with service_role bypass (same pattern
--      as record_payment_capture in 20260519170000). Remove inline loyalty.
--   2. Rewrite finalize_order_refund to set payment_status='refunded' and
--      remove inline loyalty (trigger handles it).
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Rewrite record_payment_refund
-- ─────────────────────────────────────────────────────────────────────

REVOKE EXECUTE ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC) FROM authenticated, anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.record_payment_refund(
  _order_id UUID,
  _refund_id TEXT,
  _amount NUMERIC
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _o RECORD;
  _is_service BOOLEAN := (SELECT current_setting('request.jwt.claim.role', true)) = 'service_role';
BEGIN
  -- Service_role callers (webhook, edge function) bypass auth.uid() check.
  -- Authenticated callers must have a valid session.
  IF _u IS NULL AND NOT _is_service THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;

  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

  -- Cafe-scoped authorisation. Service_role bypasses (called from webhook).
  IF NOT _is_service THEN
    IF NOT (
      public.is_cafe_owner(_u, _o.cafe_id)
      OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager'::public.app_role)
    ) THEN
      RAISE EXCEPTION 'Not authorized to refund this order';
    END IF;
  END IF;

  UPDATE public.orders SET
    payment_status = 'refunded',
    refund_id = _refund_id,
    refunded_amount = COALESCE(_amount, total_amount),
    refunded_at = now(),
    refunded_by = COALESCE(_u, refunded_by),
    status = 'cancelled'
  WHERE id = _order_id;

  -- Loyalty is handled by the credit_loyalty_on_paid trigger (fires on
  -- payment_status change from 'paid' to 'refunded'). Do NOT deduct
  -- loyalty here — that caused double-deduction. The trigger is the
  -- single source of truth.

  RETURN jsonb_build_object('id', _o.id, 'refunded', true);
END $$;

COMMENT ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC) IS
  'Records a payment refund. SECURITY: service_role can bypass auth (for webhook/edge function). '
  'Authenticated callers must be cafe owner or manager. Loyalty handled by credit_loyalty_on_paid trigger.';

-- ─────────────────────────────────────────────────────────────────────
-- 2. Rewrite finalize_order_refund
-- ─────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.finalize_order_refund(_order_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _o RECORD;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _o.cafe_id) OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager')) THEN
    RAISE EXCEPTION 'Permission denied'; END IF;
  IF _o.status != 'cancelled' OR _o.payment_status != 'paid' OR _o.refunded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Not eligible for refund'; END IF;

  -- Set payment_status = 'refunded' so the credit_loyalty_on_paid trigger
  -- fires and handles loyalty reversal. Previously this was missing, causing
  -- analytics to miss these refunds and the trigger to not fire.
  UPDATE public.orders SET
    payment_status = 'refunded',
    refunded_amount = _o.total_amount,
    refunded_at = now(),
    refunded_by = _u,
    refund_requested = false,
    refund_workflow_status = 'refunded',
    updated_at = now()
  WHERE id = _order_id;

  -- Loyalty is handled by the credit_loyalty_on_paid trigger (fires on
  -- payment_status change from 'paid' to 'refunded'). Do NOT deduct
  -- loyalty here — that caused inconsistency with the trigger path.

  INSERT INTO public.activity_logs (cafe_id, message, kind)
  VALUES (_o.cafe_id, 'Refund processed for #' || upper(left(_o.id::text, 8)), 'financial');
  RETURN jsonb_build_object('success', true);
END $$;

COMMENT ON FUNCTION public.finalize_order_refund(UUID) IS
  'Manager approves and finalizes a refund. Now sets payment_status=refunded so the '
  'credit_loyalty_on_paid trigger handles loyalty reversal. No inline loyalty logic.';

COMMIT;

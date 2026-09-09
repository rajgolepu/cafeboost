-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260901120000_payment_hardening.sql
--
-- Payment-path hardening that must live in the DB:
--  1. record_payment_refund previously OVERWROTE refunded_amount, so two
--     partial refunds of ₹50 on a ₹100 order recorded only ₹50 total while
--     ₹100 had actually left the platform. Accumulate instead, and only
--     flip payment_status to 'refunded' (and status to 'cancelled') when
--     the accumulated total reaches the order total.
--  2. Partial unique index making payment_attempts inserts idempotent:
--     Razorpay webhook retries and verify/webhook races used to pile up
--     duplicate audit rows for the same (order, event, payment) triple.
--  3. Index on cafe_subscriptions.razorpay_subscription_id — the
--     subscription webhook looks subscriptions up by this column on every
--     event (was a sequential scan).
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- 1. Refund accumulation
CREATE OR REPLACE FUNCTION public.record_payment_refund(
  _order_id UUID,
  _refund_id TEXT,
  _amount NUMERIC
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _o RECORD;
  _is_service BOOLEAN := (SELECT current_setting('request.jwt.claim.role', true)) = 'service_role';
  _new_total NUMERIC;
  _fully_refunded BOOLEAN;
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

  -- Accumulate refund amounts; default to "whatever remains" when the
  -- caller passes no explicit amount. Tolerance of ₹0.01 for float paise.
  _new_total := LEAST(
    _o.total_amount,
    COALESCE(_o.refunded_amount, 0) + COALESCE(_amount, _o.total_amount - COALESCE(_o.refunded_amount, 0))
  );
  _fully_refunded := _new_total >= _o.total_amount - 0.01;

  UPDATE public.orders SET
    payment_status = CASE WHEN _fully_refunded THEN 'refunded'::public.payment_status ELSE payment_status END,
    refund_id = COALESCE(_refund_id, refund_id),
    refunded_amount = _new_total,
    refunded_at = now(),
    refunded_by = COALESCE(_u, refunded_by),
    status = CASE WHEN _fully_refunded THEN 'cancelled'::public.order_status ELSE status END
  WHERE id = _order_id;

  -- Loyalty is handled by the credit_loyalty_on_paid trigger (fires on
  -- payment_status change from 'paid' to 'refunded'). Do NOT deduct
  -- loyalty here — that caused double-deduction. The trigger is the
  -- single source of truth.

  RETURN jsonb_build_object('id', _o.id, 'refunded', _fully_refunded, 'refunded_amount', _new_total);
END $$;

COMMENT ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC) IS
  'Records a payment refund (accumulates across partial refunds; full refund flips payment_status). SECURITY: service_role can bypass auth (for webhook/edge function). '
  'Authenticated callers must be cafe owner or manager. Loyalty handled by credit_loyalty_on_paid trigger.';

-- 2. Idempotent payment_attempts: one row per (order, event, payment).
--    Rows without a razorpay_payment_id (cash flows etc.) are excluded.
CREATE UNIQUE INDEX IF NOT EXISTS payment_attempts_dedupe_idx
  ON public.payment_attempts (order_id, event, razorpay_payment_id)
  WHERE razorpay_payment_id IS NOT NULL;

-- 3. Subscription webhook lookup path
CREATE INDEX IF NOT EXISTS idx_cafe_subscriptions_razorpay_sub_id
  ON public.cafe_subscriptions (razorpay_subscription_id)
  WHERE razorpay_subscription_id IS NOT NULL;

COMMIT;

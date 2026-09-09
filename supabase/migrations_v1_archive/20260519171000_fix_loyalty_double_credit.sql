-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519171000_fix_loyalty_double_credit.sql
-- 
-- Problem:
--   mark_order_paid (cash collection by runners) manually inserts into
--   loyalty_memberships and loyalty_transactions. But the AFTER UPDATE
--   trigger credit_loyalty_on_paid ALSO fires when payment_status flips
--   to 'paid', causing double-credit of points and double-counted visits.
--
-- Fix:
--   Remove the manual loyalty logic from mark_order_paid. The trigger
--   (credit_loyalty_on_paid from migration 20260518150000) is the single
--   source of truth for loyalty crediting on any payment path.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public.mark_order_paid(_order_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _o RECORD; _u UUID := auth.uid();
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _o.cafe_id) OR public.has_cafe_staff_role(_u, _o.cafe_id, 'runner')) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;
  IF _o.payment_status = 'paid' THEN
    RETURN JSONB_BUILD_OBJECT('id', _o.id, 'already_paid', true);
  END IF;

  UPDATE public.orders SET
    payment_status = 'paid',
    paid_at = now(),
    paid_collected_by = _u,
    payment_method = COALESCE(payment_method, 'cash'),
    status = CASE WHEN status = 'placed' THEN 'accepted'::public.order_status ELSE status END,
    accepted_at = COALESCE(accepted_at, now()),
    accepted_by = COALESCE(accepted_by, _u)
  WHERE id = _order_id;

  -- Loyalty is handled by the credit_loyalty_on_paid trigger.
  -- Do NOT insert loyalty rows here — that caused double-credit.

  RETURN JSONB_BUILD_OBJECT('id', _o.id, 'paid', true, 'awarded_points', _o.earned_points);
END $$;

COMMENT ON FUNCTION public.mark_order_paid(UUID) IS
  'Marks an order as paid (cash collection by runner/owner). Loyalty points are credited by the credit_loyalty_on_paid trigger — not manually here.';

COMMIT;

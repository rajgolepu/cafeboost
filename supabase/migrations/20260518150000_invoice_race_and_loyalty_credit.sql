-- ═══════════════════════════════════════════════════════
-- Migration: 20260518150000_invoice_race_and_loyalty_credit.sql
-- Purpose:
--   1. Eliminate the UPDATE-then-INSERT race condition in
--      generate_invoice_number() by using INSERT ... ON CONFLICT DO UPDATE.
--   2. Make loyalty actually accumulate when an order is paid (the existing
--      place_order_and_update_loyalty stored earned_points on the order but
--      never updated loyalty_memberships, despite the function name).
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────
-- 1. Atomic invoice number sequence
-- ─────────────────────────────────────────────────────────
-- Ensure the sequences row exists for every cafe so we never need a
-- separate INSERT branch that can lose a race with another concurrent
-- transaction.

CREATE OR REPLACE FUNCTION public.generate_invoice_number()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _seq BIGINT;
BEGIN
  -- Atomic upsert: if no row exists for this cafe, insert one starting at 1.
  -- If a row already exists, increment last_seq by 1 and return the new value.
  INSERT INTO public.cafe_invoice_sequences (cafe_id, last_seq)
  VALUES (NEW.cafe_id, 1)
  ON CONFLICT (cafe_id)
  DO UPDATE SET last_seq = public.cafe_invoice_sequences.last_seq + 1
  RETURNING last_seq INTO _seq;

  NEW.invoice_number := 'INV-' || LPAD(_seq::TEXT, 6, '0');
  RETURN NEW;
END $$;

COMMENT ON FUNCTION public.generate_invoice_number() IS
  'Purpose: Generates a sequential invoice number per cafe.
   Security: DEFINER. Caller: BEFORE INSERT trigger on orders.
   Concurrency: Safe under concurrent inserts via ON CONFLICT upsert.
   Side effects: Upserts cafe_invoice_sequences, sets NEW.invoice_number.';


-- ─────────────────────────────────────────────────────────
-- 2. Credit loyalty when an order transitions to payment_status = 'paid'
-- ─────────────────────────────────────────────────────────
-- When the order moves to paid we do two things:
--   - upsert a loyalty_membership row for (cafe_id, customer_user_id)
--   - bump loyalty_points and total_visits, set last_visit_at
--   - record an earned loyalty_transactions row
-- When an order is later refunded we reverse the points (but leave
-- total_visits alone — the visit happened).

CREATE OR REPLACE FUNCTION public.credit_loyalty_on_paid()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _points INTEGER := COALESCE(NEW.earned_points, 0);
BEGIN
  -- Only act when payment_status flips to 'paid' (not on every UPDATE).
  IF NEW.payment_status = 'paid'
     AND (OLD.payment_status IS DISTINCT FROM NEW.payment_status)
     AND NEW.customer_user_id IS NOT NULL
     AND _points > 0 THEN

    INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
    VALUES (NEW.cafe_id, NEW.customer_user_id, _points, 1, now())
    ON CONFLICT (cafe_id, customer_user_id)
    DO UPDATE SET
      loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points,
      total_visits   = public.loyalty_memberships.total_visits + 1,
      last_visit_at  = now();

    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, order_id, type, points, note)
    VALUES (NEW.cafe_id, NEW.customer_user_id, NEW.id, 'earned'::public.loyalty_txn_type, _points, 'Order payment');
  END IF;

  -- Reverse points when an order is refunded.
  IF NEW.payment_status = 'refunded'
     AND OLD.payment_status = 'paid'
     AND NEW.customer_user_id IS NOT NULL
     AND _points > 0 THEN

    UPDATE public.loyalty_memberships
       SET loyalty_points = GREATEST(0, loyalty_points - _points)
     WHERE cafe_id = NEW.cafe_id AND customer_user_id = NEW.customer_user_id;

    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, order_id, type, points, note)
    VALUES (NEW.cafe_id, NEW.customer_user_id, NEW.id, 'redeemed'::public.loyalty_txn_type, -_points, 'Refund reversal');
  END IF;

  RETURN NEW;
END $$;

COMMENT ON FUNCTION public.credit_loyalty_on_paid() IS
  'Purpose: Credits loyalty points and visits when an order is paid; reverses on refund.
   Security: DEFINER (so it can write to loyalty tables regardless of caller RLS).
   Caller: AFTER UPDATE trigger on orders.';

DROP TRIGGER IF EXISTS trg_credit_loyalty_on_paid ON public.orders;
CREATE TRIGGER trg_credit_loyalty_on_paid
  AFTER UPDATE OF payment_status ON public.orders
  FOR EACH ROW
  WHEN (OLD.payment_status IS DISTINCT FROM NEW.payment_status)
  EXECUTE FUNCTION public.credit_loyalty_on_paid();

-- Grant execute on the new functions to the relevant roles. Triggers run
-- as the table's privileges, but explicit grants make the intent clear and
-- allow direct calls during testing.
GRANT EXECUTE ON FUNCTION public.generate_invoice_number() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.credit_loyalty_on_paid() TO authenticated, service_role;

COMMIT;

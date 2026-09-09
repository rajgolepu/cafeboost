-- Fix: visits not incrementing when an order has zero points

BEGIN;

CREATE OR REPLACE FUNCTION public.credit_loyalty_on_paid()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _points INTEGER := COALESCE(NEW.earned_points, 0);
  _is_new_visit BOOLEAN := true;
BEGIN
  IF NEW.payment_status = 'paid'
     AND (OLD.payment_status IS DISTINCT FROM NEW.payment_status)
     AND NEW.customer_user_id IS NOT NULL THEN

    IF NEW.login_session_id IS NOT NULL THEN
      _is_new_visit := NOT EXISTS (
        SELECT 1 FROM public.orders
        WHERE cafe_id = NEW.cafe_id
          AND customer_user_id = NEW.customer_user_id
          AND login_session_id = NEW.login_session_id
          AND payment_status = 'paid'
          AND id != NEW.id
      );
    END IF;

    -- Always update visits on the first paid order in a session
    INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
    VALUES (NEW.cafe_id, NEW.customer_user_id, _points,
            CASE WHEN _is_new_visit THEN 1 ELSE 0 END, now())
    ON CONFLICT (cafe_id, customer_user_id)
    DO UPDATE SET
      loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points,
      total_visits = public.loyalty_memberships.total_visits +
                     CASE WHEN _is_new_visit THEN 1 ELSE 0 END,
      last_visit_at = now();

    -- Only add a transaction if points were actually earned
    IF _points > 0 THEN
      INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, related_order_id, type, points, note)
      VALUES (NEW.cafe_id, NEW.customer_user_id, NEW.id, 'earned'::public.loyalty_txn_type, _points, 'Order payment');
    END IF;
  END IF;

  IF NEW.payment_status = 'refunded'
     AND OLD.payment_status = 'paid'
     AND NEW.customer_user_id IS NOT NULL
     AND _points > 0 THEN
    UPDATE public.loyalty_memberships
       SET loyalty_points = GREATEST(0, loyalty_points - _points)
     WHERE cafe_id = NEW.cafe_id AND customer_user_id = NEW.customer_user_id;
    INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, related_order_id, type, points, note)
    VALUES (NEW.cafe_id, NEW.customer_user_id, NEW.id, 'redeemed'::public.loyalty_txn_type, -_points, 'Refund reversal');
  END IF;

  RETURN NEW;
END $$;

COMMIT;

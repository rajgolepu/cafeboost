-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260518200001_get_my_subscription_locked_price.sql
--
-- get_my_subscription now returns subscribed_price_monthly_inr too, so the
-- owner Billing page can show the price they're actually being charged
-- (frozen at activation), not the current plan list price (which may have
-- been edited since).
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- Postgres can't CREATE OR REPLACE a function whose return type changed.
DROP FUNCTION IF EXISTS public.get_my_subscription();

CREATE OR REPLACE FUNCTION public.get_my_subscription()
RETURNS TABLE (
  subscription_id UUID,
  cafe_id UUID,
  status public.subscription_status,
  plan_code TEXT,
  plan_name TEXT,
  price_monthly_inr INTEGER,            -- the live plan price (for new subscribers)
  subscribed_price_monthly_inr INTEGER, -- frozen price for the active subscription
  trial_started_at TIMESTAMPTZ,
  trial_ends_at TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  past_due_since TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN,
  trial_days_remaining INTEGER,
  grace_days_remaining INTEGER,
  can_accept_orders BOOLEAN
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _grace_days INTEGER;
BEGIN
  SELECT COALESCE((value->>'days')::INT, 7) INTO _grace_days
  FROM public.platform_settings WHERE key = 'past_due_grace_days';
  IF _grace_days IS NULL THEN _grace_days := 7; END IF;

  RETURN QUERY
  SELECT
    s.id,
    s.cafe_id,
    s.status,
    p.code,
    p.name,
    p.price_monthly_inr,
    s.subscribed_price_monthly_inr,
    s.trial_started_at,
    s.trial_ends_at,
    s.current_period_end,
    s.past_due_since,
    s.cancel_at_period_end,
    CASE WHEN s.trial_ends_at IS NULL THEN NULL
         ELSE GREATEST(0, EXTRACT(DAY FROM s.trial_ends_at - now())::INT)
    END AS trial_days_remaining,
    CASE WHEN s.past_due_since IS NULL THEN NULL
         ELSE GREATEST(0, _grace_days - EXTRACT(DAY FROM now() - s.past_due_since)::INT)
    END AS grace_days_remaining,
    public.can_accept_orders(s.cafe_id) AS can_accept_orders
  FROM public.cafe_subscriptions s
  LEFT JOIN public.subscription_plans p ON p.id = s.plan_id
  JOIN public.cafes c ON c.id = s.cafe_id
  WHERE c.owner_user_id = auth.uid()
  LIMIT 1;
END $$;
GRANT EXECUTE ON FUNCTION public.get_my_subscription() TO authenticated;

COMMIT;

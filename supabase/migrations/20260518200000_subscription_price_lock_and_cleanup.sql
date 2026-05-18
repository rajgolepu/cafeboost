-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260518200000_subscription_price_lock_and_cleanup.sql
--
-- Three changes related to subscription pricing & lifecycle correctness:
--
--   1. subscribed_price_monthly_inr column on cafe_subscriptions
--      Locks the price the customer agreed to at the moment Razorpay
--      activated their subscription. Razorpay's plan amount is immutable
--      once charges run, so the price the customer is being charged is
--      whatever it was at activation time — even if an admin later edits
--      subscription_plans.price_monthly_inr. The Billing page reads from
--      this snapshot (falling back to the plan's current price if NULL,
--      e.g. for legacy subscriptions before this column existed).
--
--   2. Trigger to clear razorpay_plan_id when price changes
--      Razorpay's `Plan` object is immutable. We can't update its price.
--      The next subscriber on a "changed price" plan must therefore get a
--      brand new Razorpay Plan with the new price. Easiest enforcement:
--      whenever price_monthly_inr changes, NULL out razorpay_plan_id so
--      razorpay-create-subscription re-creates the Razorpay Plan lazily
--      on the next subscription. This keeps our DB and Razorpay in sync.
--
--   3. Self-heal any subscriptions stuck with plan_id set while still
--      trialing (the create-subscription bug fixed in this change set).
--      A trialing subscription with a razorpay_subscription_id but
--      status='trialing' means the owner abandoned checkout — we want
--      plan_id NULL so the UI shows "Free trial" not "Growth".
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- 1. Snapshot column
ALTER TABLE public.cafe_subscriptions
  ADD COLUMN IF NOT EXISTS subscribed_price_monthly_inr INTEGER;
COMMENT ON COLUMN public.cafe_subscriptions.subscribed_price_monthly_inr IS
  'Price (₹/mo) the customer was actively subscribed at when Razorpay activated the subscription. Frozen on activation — does not change if subscription_plans is edited later. NULL means the subscription has not been activated yet.';

-- 2. Trigger: when price_monthly_inr or price_yearly_inr changes on a
--    subscription_plan, clear razorpay_plan_id so the next subscribe
--    creates a fresh Razorpay Plan with the new price.
CREATE OR REPLACE FUNCTION public.subscription_plans_price_change()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.price_monthly_inr IS DISTINCT FROM OLD.price_monthly_inr)
     OR (NEW.price_yearly_inr IS DISTINCT FROM OLD.price_yearly_inr) THEN
    NEW.razorpay_plan_id := NULL;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_subscription_plans_price_change ON public.subscription_plans;
CREATE TRIGGER trg_subscription_plans_price_change
  BEFORE UPDATE ON public.subscription_plans
  FOR EACH ROW EXECUTE FUNCTION public.subscription_plans_price_change();

COMMENT ON FUNCTION public.subscription_plans_price_change() IS
  'Clears razorpay_plan_id when a plan price is edited. Razorpay Plan amounts are immutable, so the next subscriber must get a fresh plan.';

-- 3. Self-heal: clear plan_id on subscriptions where the owner abandoned
--    checkout. razorpay_subscription_id remains so we know there was an
--    in-flight subscription (the webhook can still recover it if the
--    customer comes back and completes the mandate).
UPDATE public.cafe_subscriptions
   SET plan_id = NULL
 WHERE status = 'trialing'
   AND plan_id IS NOT NULL
   AND subscribed_price_monthly_inr IS NULL;  -- never been activated

COMMIT;

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260518170001_subscriptions_schema.sql
-- Phase: 3 (Sellability)
-- Depends on: 20260518170000_super_admin_enum.sql (which must commit first
--             so 'super_admin'::app_role is usable)
--
-- Creates:
--   1. is_super_admin() helper
--   2. subscription_plans, cafe_subscriptions, billing_events, platform_settings
--   3. subscription_status enum
--   4. RLS policies
--   5. RPCs:
--        get_my_subscription, can_accept_orders,
--        admin_extend_trial, admin_change_plan, admin_set_subscription_status,
--        get_platform_metrics, list_cafes_for_admin
--   6. Trigger: auto-create trialing subscription on cafe insert
--   7. Trigger: enforce subscription gate on orders insert
--   8. Seed default plans (Starter / Growth / Roastery)
--   9. Seed default platform settings
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────
-- 1. is_super_admin helper
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_super_admin(_user_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = 'super_admin'::public.app_role
  );
$$;
COMMENT ON FUNCTION public.is_super_admin(UUID) IS
  'Returns TRUE if the given user (or auth.uid() by default) has the super_admin role.
   SECURITY DEFINER so RLS policies can call it without recursion.';
GRANT EXECUTE ON FUNCTION public.is_super_admin(UUID) TO authenticated, anon;


-- ─────────────────────────────────────────────────────────────────────
-- 2. subscription_status enum
-- ─────────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'subscription_status') THEN
    CREATE TYPE public.subscription_status AS ENUM (
      'trialing', 'active', 'past_due', 'cancelled', 'paused'
    );
  END IF;
END $$;


-- ─────────────────────────────────────────────────────────────────────
-- 3. subscription_plans
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  price_monthly_inr INTEGER NOT NULL,
  price_yearly_inr INTEGER,
  features JSONB NOT NULL DEFAULT '[]',
  max_locations INTEGER NOT NULL DEFAULT 1,
  max_customers INTEGER,
  is_active BOOLEAN NOT NULL DEFAULT true,
  display_order INTEGER NOT NULL DEFAULT 0,
  razorpay_plan_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.subscription_plans IS
  'Pricing tiers offered to cafe owners. Editable by super_admin.';

ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read active plans" ON public.subscription_plans;
CREATE POLICY "Public read active plans" ON public.subscription_plans
  FOR SELECT USING (is_active = true);

DROP POLICY IF EXISTS "Super admin manage plans" ON public.subscription_plans;
CREATE POLICY "Super admin manage plans" ON public.subscription_plans
  FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

DROP TRIGGER IF EXISTS trg_subscription_plans_updated_at ON public.subscription_plans;
CREATE TRIGGER trg_subscription_plans_updated_at
  BEFORE UPDATE ON public.subscription_plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ─────────────────────────────────────────────────────────────────────
-- 4. cafe_subscriptions
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cafe_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  plan_id UUID REFERENCES public.subscription_plans(id) ON DELETE SET NULL,
  status public.subscription_status NOT NULL DEFAULT 'trialing',
  trial_started_at TIMESTAMPTZ,
  trial_ends_at TIMESTAMPTZ,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
  past_due_since TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  paused_reason TEXT,
  razorpay_subscription_id TEXT,
  razorpay_customer_id TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(cafe_id)
);
COMMENT ON TABLE public.cafe_subscriptions IS
  'Current subscription state for each cafe. Lifecycle: trialing -> active -> past_due -> cancelled (or paused at any point).';
CREATE INDEX IF NOT EXISTS idx_cafe_subscriptions_status ON public.cafe_subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_cafe_subscriptions_cafe_id ON public.cafe_subscriptions(cafe_id);

ALTER TABLE public.cafe_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner read own subscription" ON public.cafe_subscriptions;
CREATE POLICY "Owner read own subscription" ON public.cafe_subscriptions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.cafes c
      WHERE c.id = cafe_subscriptions.cafe_id AND c.owner_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Super admin manage subscriptions" ON public.cafe_subscriptions;
CREATE POLICY "Super admin manage subscriptions" ON public.cafe_subscriptions
  FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

DROP TRIGGER IF EXISTS trg_cafe_subscriptions_updated_at ON public.cafe_subscriptions;
CREATE TRIGGER trg_cafe_subscriptions_updated_at
  BEFORE UPDATE ON public.cafe_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ─────────────────────────────────────────────────────────────────────
-- 5. billing_events
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.billing_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID REFERENCES public.cafes(id) ON DELETE SET NULL,
  subscription_id UUID REFERENCES public.cafe_subscriptions(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  amount_inr INTEGER,
  razorpay_payment_id TEXT,
  razorpay_subscription_id TEXT,
  raw JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.billing_events IS
  'Append-only audit log of all subscription / billing events. Never updated, never deleted.';
CREATE INDEX IF NOT EXISTS idx_billing_events_cafe_id ON public.billing_events(cafe_id);
CREATE INDEX IF NOT EXISTS idx_billing_events_subscription_id ON public.billing_events(subscription_id);
CREATE INDEX IF NOT EXISTS idx_billing_events_created_at ON public.billing_events(created_at DESC);

ALTER TABLE public.billing_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner read own billing events" ON public.billing_events;
CREATE POLICY "Owner read own billing events" ON public.billing_events
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.cafes c
      WHERE c.id = billing_events.cafe_id AND c.owner_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Super admin read billing events" ON public.billing_events;
CREATE POLICY "Super admin read billing events" ON public.billing_events
  FOR SELECT USING (public.is_super_admin());


-- ─────────────────────────────────────────────────────────────────────
-- 6. platform_settings
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.platform_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  description TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES auth.users(id)
);
COMMENT ON TABLE public.platform_settings IS
  'Global platform configuration. Editable only by super_admin.';

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Super admin manage settings" ON public.platform_settings;
CREATE POLICY "Super admin manage settings" ON public.platform_settings
  FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());


-- ─────────────────────────────────────────────────────────────────────
-- 7. RPCs
-- ─────────────────────────────────────────────────────────────────────

-- 7.1 can_accept_orders
CREATE OR REPLACE FUNCTION public.can_accept_orders(_cafe_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _status public.subscription_status;
  _trial_ends TIMESTAMPTZ;
  _past_due_since TIMESTAMPTZ;
  _grace_days INTEGER;
BEGIN
  SELECT status, trial_ends_at, past_due_since
    INTO _status, _trial_ends, _past_due_since
  FROM public.cafe_subscriptions
  WHERE cafe_id = _cafe_id;

  IF NOT FOUND THEN RETURN TRUE; END IF;
  IF _status IN ('cancelled', 'paused') THEN RETURN FALSE; END IF;
  IF _status = 'trialing' THEN
    RETURN _trial_ends IS NULL OR _trial_ends > now();
  END IF;
  IF _status = 'active' THEN RETURN TRUE; END IF;

  IF _status = 'past_due' THEN
    SELECT COALESCE((value->>'days')::INT, 7) INTO _grace_days
    FROM public.platform_settings WHERE key = 'past_due_grace_days';
    IF _grace_days IS NULL THEN _grace_days := 7; END IF;
    RETURN _past_due_since IS NULL
      OR (now() - _past_due_since) < (_grace_days || ' days')::INTERVAL;
  END IF;

  RETURN FALSE;
END $$;
GRANT EXECUTE ON FUNCTION public.can_accept_orders(UUID) TO authenticated, anon;


-- 7.2 get_my_subscription
CREATE OR REPLACE FUNCTION public.get_my_subscription()
RETURNS TABLE (
  subscription_id UUID,
  cafe_id UUID,
  status public.subscription_status,
  plan_code TEXT,
  plan_name TEXT,
  price_monthly_inr INTEGER,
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
DECLARE
  _grace_days INTEGER;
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


-- 7.3 admin_extend_trial
CREATE OR REPLACE FUNCTION public.admin_extend_trial(_cafe_id UUID, _days INTEGER)
RETURNS public.cafe_subscriptions LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _sub public.cafe_subscriptions;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'super_admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _days <= 0 OR _days > 365 THEN RAISE EXCEPTION 'days must be 1..365'; END IF;

  UPDATE public.cafe_subscriptions
     SET trial_ends_at = COALESCE(trial_ends_at, now()) + (_days || ' days')::INTERVAL,
         status = 'trialing',
         past_due_since = NULL
   WHERE cafe_id = _cafe_id
   RETURNING * INTO _sub;

  INSERT INTO public.billing_events(cafe_id, subscription_id, event_type, raw)
  VALUES (_cafe_id, _sub.id, 'admin.trial_extended',
          jsonb_build_object('days', _days, 'admin_user_id', auth.uid()));
  RETURN _sub;
END $$;
GRANT EXECUTE ON FUNCTION public.admin_extend_trial(UUID, INTEGER) TO authenticated;


-- 7.4 admin_change_plan
CREATE OR REPLACE FUNCTION public.admin_change_plan(_cafe_id UUID, _plan_id UUID)
RETURNS public.cafe_subscriptions LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _sub public.cafe_subscriptions;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'super_admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;

  UPDATE public.cafe_subscriptions
     SET plan_id = _plan_id,
         status = CASE WHEN status IN ('cancelled','paused') THEN 'active'::public.subscription_status ELSE status END,
         past_due_since = NULL
   WHERE cafe_id = _cafe_id
   RETURNING * INTO _sub;

  INSERT INTO public.billing_events(cafe_id, subscription_id, event_type, raw)
  VALUES (_cafe_id, _sub.id, 'admin.plan_change',
          jsonb_build_object('plan_id', _plan_id, 'admin_user_id', auth.uid()));
  RETURN _sub;
END $$;
GRANT EXECUTE ON FUNCTION public.admin_change_plan(UUID, UUID) TO authenticated;


-- 7.5 admin_set_subscription_status
CREATE OR REPLACE FUNCTION public.admin_set_subscription_status(_cafe_id UUID, _new_status public.subscription_status, _reason TEXT DEFAULT NULL)
RETURNS public.cafe_subscriptions LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _sub public.cafe_subscriptions;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'super_admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;

  UPDATE public.cafe_subscriptions
     SET status = _new_status,
         paused_at = CASE WHEN _new_status = 'paused' THEN now() ELSE NULL END,
         paused_reason = CASE WHEN _new_status = 'paused' THEN _reason ELSE NULL END,
         cancelled_at = CASE WHEN _new_status = 'cancelled' THEN now() ELSE cancelled_at END,
         past_due_since = CASE WHEN _new_status = 'past_due' THEN now() ELSE NULL END
   WHERE cafe_id = _cafe_id
   RETURNING * INTO _sub;

  INSERT INTO public.billing_events(cafe_id, subscription_id, event_type, raw)
  VALUES (_cafe_id, _sub.id, 'admin.status_change',
          jsonb_build_object('new_status', _new_status, 'reason', _reason, 'admin_user_id', auth.uid()));
  RETURN _sub;
END $$;
GRANT EXECUTE ON FUNCTION public.admin_set_subscription_status(UUID, public.subscription_status, TEXT) TO authenticated;


-- 7.6 get_platform_metrics
CREATE OR REPLACE FUNCTION public.get_platform_metrics()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _result JSONB;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'super_admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT jsonb_build_object(
    'total_cafes',       (SELECT COUNT(*) FROM public.cafes),
    'onboarded_cafes',   (SELECT COUNT(*) FROM public.cafes WHERE onboarding_completed = true),
    'trialing',          (SELECT COUNT(*) FROM public.cafe_subscriptions WHERE status = 'trialing'),
    'active',            (SELECT COUNT(*) FROM public.cafe_subscriptions WHERE status = 'active'),
    'past_due',          (SELECT COUNT(*) FROM public.cafe_subscriptions WHERE status = 'past_due'),
    'cancelled',         (SELECT COUNT(*) FROM public.cafe_subscriptions WHERE status = 'cancelled'),
    'paused',            (SELECT COUNT(*) FROM public.cafe_subscriptions WHERE status = 'paused'),
    'mrr_inr',           COALESCE((
      SELECT SUM(p.price_monthly_inr)
      FROM public.cafe_subscriptions s JOIN public.subscription_plans p ON p.id = s.plan_id
      WHERE s.status = 'active'
    ), 0),
    'signups_30d',       (SELECT COUNT(*) FROM public.cafes WHERE created_at > now() - INTERVAL '30 days'),
    'orders_30d',        (SELECT COUNT(*) FROM public.orders WHERE created_at > now() - INTERVAL '30 days'),
    'gmv_30d_inr',       COALESCE((
      SELECT SUM(total_amount)
      FROM public.orders
      WHERE created_at > now() - INTERVAL '30 days' AND payment_status = 'paid'
    ), 0)
  ) INTO _result;
  RETURN _result;
END $$;
GRANT EXECUTE ON FUNCTION public.get_platform_metrics() TO authenticated;


-- 7.7 list_cafes_for_admin
CREATE OR REPLACE FUNCTION public.list_cafes_for_admin(_search TEXT DEFAULT NULL, _status_filter TEXT DEFAULT NULL, _limit INT DEFAULT 100, _offset INT DEFAULT 0)
RETURNS TABLE (
  cafe_id UUID,
  cafe_name TEXT,
  cafe_slug TEXT,
  city TEXT,
  owner_email TEXT,
  owner_name TEXT,
  subscription_status public.subscription_status,
  plan_code TEXT,
  trial_ends_at TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  cafe_created_at TIMESTAMPTZ,
  total_orders BIGINT,
  total_revenue_inr NUMERIC
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'super_admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
  SELECT
    c.id,
    c.name,
    c.slug,
    c.city,
    pr.email,
    pr.full_name,
    s.status,
    pl.code,
    s.trial_ends_at,
    s.current_period_end,
    c.created_at,
    COALESCE(oc.cnt, 0)::BIGINT,
    COALESCE(oc.rev, 0)
  FROM public.cafes c
  LEFT JOIN public.cafe_subscriptions s ON s.cafe_id = c.id
  LEFT JOIN public.subscription_plans pl ON pl.id = s.plan_id
  LEFT JOIN public.profiles pr ON pr.user_id = c.owner_user_id
  LEFT JOIN LATERAL (
    SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount), 0) AS rev
    FROM public.orders WHERE cafe_id = c.id AND payment_status = 'paid'
  ) oc ON true
  WHERE
    (_search IS NULL OR c.name ILIKE '%' || _search || '%' OR c.slug ILIKE '%' || _search || '%' OR pr.email ILIKE '%' || _search || '%')
    AND (_status_filter IS NULL OR s.status::TEXT = _status_filter)
  ORDER BY c.created_at DESC
  LIMIT _limit OFFSET _offset;
END $$;
GRANT EXECUTE ON FUNCTION public.list_cafes_for_admin(TEXT, TEXT, INT, INT) TO authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 8. Trigger: auto-create trialing subscription on cafe insert
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.cafe_create_default_subscription()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _trial_days INTEGER;
BEGIN
  SELECT COALESCE((value->>'days')::INT, 14) INTO _trial_days
  FROM public.platform_settings WHERE key = 'trial_days';
  IF _trial_days IS NULL THEN _trial_days := 14; END IF;

  INSERT INTO public.cafe_subscriptions (cafe_id, status, trial_started_at, trial_ends_at)
  VALUES (NEW.id, 'trialing', now(), now() + (_trial_days || ' days')::INTERVAL)
  ON CONFLICT (cafe_id) DO NOTHING;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_cafe_create_subscription ON public.cafes;
CREATE TRIGGER trg_cafe_create_subscription
  AFTER INSERT ON public.cafes
  FOR EACH ROW EXECUTE FUNCTION public.cafe_create_default_subscription();


-- Backfill: any existing cafes without a subscription get a fresh 14-day
-- trial STARTING NOW (not backdated to created_at). If we backdated it,
-- any cafe older than 14 days would land in "trial expired" state and the
-- new enforce_subscription_gate trigger would block all their orders the
-- moment this migration deploys. That's a production-safety choice: give
-- existing customers a free trial window from the day we ship subscriptions.
INSERT INTO public.cafe_subscriptions (cafe_id, status, trial_started_at, trial_ends_at)
SELECT c.id, 'trialing', now(), now() + INTERVAL '14 days'
FROM public.cafes c
LEFT JOIN public.cafe_subscriptions s ON s.cafe_id = c.id
WHERE s.id IS NULL
ON CONFLICT (cafe_id) DO NOTHING;


-- ─────────────────────────────────────────────────────────────────────
-- 9. Trigger: enforce subscription gate on orders insert
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.enforce_subscription_gate()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.can_accept_orders(NEW.cafe_id) THEN
    RAISE EXCEPTION 'This cafe is not accepting orders right now.'
      USING ERRCODE = 'check_violation', HINT = 'Subscription expired or paused.';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_orders_subscription_gate ON public.orders;
CREATE TRIGGER trg_orders_subscription_gate
  BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.enforce_subscription_gate();


-- ─────────────────────────────────────────────────────────────────────
-- 10. Seed default plans
-- ─────────────────────────────────────────────────────────────────────
INSERT INTO public.subscription_plans (code, name, description, price_monthly_inr, price_yearly_inr, features, max_locations, max_customers, display_order)
VALUES
  ('starter', 'Starter', 'For new cafes finding their regulars.', 999, 9990,
   '["Up to 500 customers","Loyalty rewards","Basic bookings","Email support"]'::jsonb, 1, 500, 1),
  ('growth', 'Growth', 'Most popular for busy neighborhood spots.', 2499, 24990,
   '["Unlimited customers","QR ordering","SMS marketing","Advanced analytics","Priority support"]'::jsonb, 1, NULL, 2),
  ('roastery', 'Roastery', 'For multi-location cafes & roasters.', 4999, 49990,
   '["Up to 5 locations","Custom branding","API access","Dedicated manager"]'::jsonb, 5, NULL, 3)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  price_monthly_inr = EXCLUDED.price_monthly_inr,
  price_yearly_inr = EXCLUDED.price_yearly_inr,
  features = EXCLUDED.features,
  max_locations = EXCLUDED.max_locations,
  max_customers = EXCLUDED.max_customers,
  display_order = EXCLUDED.display_order;


-- ─────────────────────────────────────────────────────────────────────
-- 11. Seed default platform settings
-- ─────────────────────────────────────────────────────────────────────
INSERT INTO public.platform_settings (key, value, description) VALUES
  ('trial_days',           '{"days": 14}'::jsonb, 'Free trial length on signup'),
  ('past_due_grace_days',  '{"days": 7}'::jsonb,  'Days a past_due cafe can keep accepting orders'),
  ('support_email',        '"hello@cafeboost.app"'::jsonb, 'Customer-facing support email'),
  ('platform_currency',    '"INR"'::jsonb,        'Pricing currency (subscriptions)'),
  ('default_plan_code',    '"growth"'::jsonb,     'Plan to recommend in upgrade flows')
ON CONFLICT (key) DO NOTHING;

COMMIT;

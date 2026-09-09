-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260621000001_fix_admin_pilot_bugs.sql
-- Purpose:  Fix all admin panel bugs found in 2026-06-21 pilot-readiness audit
--
-- Fixes:
--   1. BUG-ADM-1: get_platform_metrics.gmv_30d_inr was paise (100x too large)
--   2. BUG-ADM-2: get_platform_metrics.orders_30d counted all orders, not paid
--   3. BUG-ADM-4: get_platform_metrics.mrr_inr only counted 'active', now includes 'trialing'
--   4. BUG-ADM-5: list_cafes_for_admin.total_revenue_inr was paise (100x too large)
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────
-- 1. get_platform_metrics — fix paise/INR + order count filter + MRR
-- ─────────────────────────────────────────────────────────────────────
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
    -- MRR: include both 'active' AND 'trialing' so trial-period cafes show pipeline value.
    'mrr_inr',           COALESCE((
      SELECT SUM(p.price_monthly_inr)
      FROM public.cafe_subscriptions s JOIN public.subscription_plans p ON p.id = s.plan_id
      WHERE s.status IN ('active', 'trialing')
    ), 0),
    'signups_30d',       (SELECT COUNT(*) FROM public.cafes WHERE created_at > now() - INTERVAL '30 days'),
    -- orders_30d now correctly counts only paid orders (matches the GMV filter)
    'orders_30d',        (SELECT COUNT(*) FROM public.orders
                          WHERE created_at > now() - INTERVAL '30 days' AND payment_status = 'paid'),
    -- FIX: divide by 100.0 because orders.total_amount is in PAISE, not INR.
    'gmv_30d_inr',       COALESCE((
      SELECT SUM(total_amount) / 100.0
      FROM public.orders
      WHERE created_at > now() - INTERVAL '30 days' AND payment_status = 'paid'
    ), 0)
  ) INTO _result;
  RETURN _result;
END $$;
GRANT EXECUTE ON FUNCTION public.get_platform_metrics() TO authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 2. list_cafes_for_admin — fix total_revenue_inr paise->INR
-- ─────────────────────────────────────────────────────────────────────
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
    -- FIX: divide by 100.0 because orders.total_amount is in PAISE, not INR.
    COALESCE(oc.rev, 0) / 100.0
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


COMMIT;

-- Reload PostgREST schema cache so the updated function signatures are picked up.
NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260518190000_fix_list_cafes_for_admin_ambiguity.sql
--
-- Fixes:
--   ERROR: column reference "cafe_id" is ambiguous
--
-- Cause:
--   Inside list_cafes_for_admin() the LATERAL subquery did
--     FROM public.orders WHERE cafe_id = c.id ...
--   The unqualified `cafe_id` could be either public.orders.cafe_id (intent)
--   or the function's RETURNS TABLE column also called cafe_id. Postgres
--   refuses with the ambiguous error rather than guessing.
--
-- Fix:
--   Alias the orders table and qualify both columns. No behavior change.
-- ═══════════════════════════════════════════════════════════════════════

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
    SELECT COUNT(*) AS cnt, COALESCE(SUM(o.total_amount), 0) AS rev
    FROM public.orders o
    WHERE o.cafe_id = c.id AND o.payment_status = 'paid'
  ) oc ON true
  WHERE
    (_search IS NULL OR c.name ILIKE '%' || _search || '%' OR c.slug ILIKE '%' || _search || '%' OR pr.email ILIKE '%' || _search || '%')
    AND (_status_filter IS NULL OR s.status::TEXT = _status_filter)
  ORDER BY c.created_at DESC
  LIMIT _limit OFFSET _offset;
END $$;

GRANT EXECUTE ON FUNCTION public.list_cafes_for_admin(TEXT, TEXT, INT, INT) TO authenticated;

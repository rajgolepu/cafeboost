-- Fix list_cafes_for_admin: ambiguous 'cafe_id' in the LATERAL subquery
-- (orders.cafe_id vs cafe_subscriptions.cafe_id)
-- And apply the paise->INR fix (BUG-ADM-5) that was previously merged
-- in 20260621000001 but the function signature conflicted and Postgres
-- kept the broken version. Re-apply the fix here in isolation.

BEGIN;

-- 1. list_cafes_for_admin — qualify cafe_id and divide by 100.0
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
    -- FIX BUG-ADM-5: divide by 100.0 because orders.total_amount is in PAISE, not INR.
    COALESCE(oc.rev, 0) / 100.0
  FROM public.cafes c
  LEFT JOIN public.cafe_subscriptions s ON s.cafe_id = c.id
  LEFT JOIN public.subscription_plans pl ON pl.id = s.plan_id
  LEFT JOIN public.profiles pr ON pr.user_id = c.owner_user_id
  LEFT JOIN LATERAL (
    SELECT COUNT(*) AS cnt, COALESCE(SUM(o.total_amount), 0) AS rev
    FROM public.orders o
    -- qualify: o.cafe_id avoids "ambiguous column" because both orders
    -- and cafe_subscriptions (joined as `s`) have a cafe_id column.
    WHERE o.cafe_id = c.id AND o.payment_status = 'paid'
  ) oc ON true
  WHERE
    (_search IS NULL OR c.name ILIKE '%' || _search || '%' OR c.slug ILIKE '%' || _search || '%' OR pr.email ILIKE '%' || _search || '%')
    AND (_status_filter IS NULL OR s.status::TEXT = _status_filter)
  ORDER BY c.created_at DESC
  LIMIT _limit OFFSET _offset;
END $$;
GRANT EXECUTE ON FUNCTION public.list_cafes_for_admin(TEXT, TEXT, INT, INT) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

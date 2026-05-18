-- ============================================================
-- Auth and Metrics Fixes
-- 1. Fix recursive RLS on user_roles
-- 2. Add missing hours_worked to get_staff_performance
-- ============================================================

BEGIN;

-- 1. Fix RLS on user_roles (Remove recursive has_role check)
DROP POLICY IF EXISTS user_roles_self_select ON public.user_roles;
CREATE POLICY user_roles_self_select ON public.user_roles FOR SELECT
  USING ((select auth.uid()) = user_id);
COMMENT ON POLICY user_roles_self_select ON public.user_roles IS 'Who: self. Why: Users need to know their own roles. When: UID matches user_id.';

-- 2. Update get_staff_performance to include hours_worked
CREATE OR REPLACE FUNCTION public.get_staff_performance(_cafe_id UUID, _days INT DEFAULT 7)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _start TIMESTAMPTZ := now() - (_days || ' days')::INTERVAL; _rows JSONB;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY (t.orders_accepted + t.orders_prepared + t.orders_served + t.orders_completed) DESC), '[]'::JSONB)
  INTO _rows FROM (
    SELECT cs.user_id, cs.role::TEXT AS role,
      COALESCE(NULLIF(cs.full_name, ''), p.full_name, p.email, 'Staff') AS name,
      COALESCE(cs.email, p.email) AS email, cs.status, cs.joined_at,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.accepted_by = cs.user_id AND o.accepted_at >= _start) AS orders_accepted,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.prepared_by = cs.user_id AND o.ready_at >= _start) AS orders_prepared,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.served_by = cs.user_id AND o.served_at >= _start) AS orders_served,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.completed_by = cs.user_id AND o.completed_at >= _start) AS orders_completed,
      COALESCE((SELECT SUM(total_amount) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.payment_status = 'paid'
        AND (o.accepted_by = cs.user_id OR o.prepared_by = cs.user_id OR o.served_by = cs.user_id OR o.completed_by = cs.user_id)
        AND o.created_at >= _start), 0) AS revenue_touched,
      COALESCE((SELECT AVG(EXTRACT(EPOCH FROM (ready_at - preparing_at))) FROM public.orders
        WHERE cafe_id = _cafe_id AND prepared_by = cs.user_id AND ready_at >= _start AND preparing_at IS NOT NULL), 0)::INT AS avg_prep_seconds,
      COALESCE((SELECT SUM(EXTRACT(EPOCH FROM (COALESCE(clock_out_at, now()) - clock_in_at)) - total_break_seconds) / 3600.0
        FROM public.staff_shifts WHERE cafe_id = _cafe_id AND user_id = cs.user_id AND clock_in_at >= _start), 0) AS hours_worked,
      EXISTS(SELECT 1 FROM public.staff_shifts WHERE cafe_id = _cafe_id AND user_id = cs.user_id AND clock_out_at IS NULL) AS on_shift
    FROM public.cafe_staff cs LEFT JOIN public.profiles p ON p.user_id = cs.user_id
    WHERE cs.cafe_id = _cafe_id AND cs.status = 'active'
  ) t;
  RETURN jsonb_build_object('staff', _rows, 'period_days', _days);
END $$;

COMMIT;

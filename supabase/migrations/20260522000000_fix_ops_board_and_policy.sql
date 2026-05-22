-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260522000000_fix_ops_board_and_policy.sql
-- Severity: HIGH — fixes unpaid orders invisible on owner board + policy leak
--
-- Problem 1: get_live_ops_board filters `payment_method IS NOT NULL`.
--   Online UPI orders have payment_method=NULL until webhook fires.
--   Owner never sees pending online orders on the live board.
--
-- Problem 2: 20260520000000 tries to DROP POLICY "Customer place orders"
--   but the actual policy name is "orders_customer_insert". The DROP
--   silently does nothing, leaving the customer INSERT policy active.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Fix get_live_ops_board: remove payment_method filter
-- ─────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.get_live_ops_board(_cafe_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public STABLE AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _orders JSONB; _staff JSONB; _cfg RECORD;
  _today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT (public.is_cafe_owner(_u, _cafe_id) OR public.has_cafe_staff_role(_u, _cafe_id, 'manager')) THEN
    RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT stuck_unaccepted_minutes, stuck_kitchen_minutes, stuck_ready_minutes, eta_presets
    INTO _cfg FROM public.cafes WHERE id = _cafe_id;
  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.created_at), '[]'::JSONB) INTO _orders FROM (
    SELECT o.id, o.customer_name, o.table_no, o.source::TEXT, o.status::TEXT, o.payment_status::TEXT,
      o.payment_method, o.total_amount, o.created_at, o.accepted_at, o.preparing_at, o.ready_at, o.served_at,
      o.wait_eta_minutes, o.eta_updated_at, o.assigned_staff_id, o.cancellation_requested,
      EXTRACT(EPOCH FROM (now() - o.created_at))::INT AS age_seconds,
      CASE WHEN o.status = 'placed' AND EXTRACT(EPOCH FROM (now() - o.created_at)) > _cfg.stuck_unaccepted_minutes*60 THEN 'unaccepted'
           WHEN o.status IN ('accepted','preparing') AND EXTRACT(EPOCH FROM (now() - COALESCE(o.accepted_at,o.created_at))) > _cfg.stuck_kitchen_minutes*60 THEN 'kitchen'
           WHEN o.status = 'ready' AND EXTRACT(EPOCH FROM (now() - o.ready_at)) > _cfg.stuck_ready_minutes*60 THEN 'ready'
           ELSE NULL END AS stuck_reason,
      COALESCE(NULLIF(cs.full_name,''), p.full_name, p.email) AS assignee_name,
      cs.role::TEXT AS assignee_role
    FROM public.orders o
    LEFT JOIN public.cafe_staff cs ON cs.user_id = o.assigned_staff_id AND cs.cafe_id = o.cafe_id
    LEFT JOIN public.profiles p ON p.user_id = o.assigned_staff_id
    WHERE o.cafe_id = _cafe_id
      AND o.status IN ('placed','accepted','preparing','ready','served')
  ) t;
  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.on_shift DESC, t.name), '[]'::JSONB) INTO _staff FROM (
    SELECT cs.user_id, cs.role::TEXT AS role,
      COALESCE(NULLIF(cs.full_name,''), p.full_name, p.email, 'Staff') AS name,
      public.is_on_shift(cs.user_id, _cafe_id) AS on_shift,
      EXISTS (SELECT 1 FROM public.staff_breaks b JOIN public.staff_shifts s ON s.id = b.shift_id
              WHERE b.user_id = cs.user_id AND s.cafe_id = _cafe_id AND b.ended_at IS NULL AND s.clock_out_at IS NULL) AS on_break,
      (SELECT clock_in_at FROM public.staff_shifts s WHERE s.user_id = cs.user_id AND s.cafe_id = _cafe_id AND s.clock_out_at IS NULL LIMIT 1) AS clock_in_at,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id
        AND (o.accepted_by = cs.user_id OR o.prepared_by = cs.user_id OR o.served_by = cs.user_id OR o.completed_by = cs.user_id)
        AND o.created_at >= _today)::INT AS orders_today
    FROM public.cafe_staff cs LEFT JOIN public.profiles p ON p.user_id = cs.user_id
    WHERE cs.cafe_id = _cafe_id AND cs.status = 'active'
  ) t;
  RETURN jsonb_build_object('orders', _orders, 'staff', _staff, 'config', jsonb_build_object(
    'stuck_unaccepted_minutes', _cfg.stuck_unaccepted_minutes, 'stuck_kitchen_minutes', _cfg.stuck_kitchen_minutes,
    'stuck_ready_minutes', _cfg.stuck_ready_minutes, 'eta_presets', _cfg.eta_presets));
END $$;
COMMENT ON FUNCTION public.get_live_ops_board(UUID) IS 'Purpose: Retrieves data for the manager live operations dashboard. Security: DEFINER. Caller: RPC from staff client. Auth checks: Verifies manager or owner role. Side effects: None (STABLE). Fixed: removed payment_method IS NOT NULL filter so pending online orders are visible.';

-- ─────────────────────────────────────────────────────────────────────
-- 2. Drop the customer INSERT policy on orders (correct name)
-- ─────────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS orders_customer_insert ON public.orders;

COMMIT;

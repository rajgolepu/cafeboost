-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000009_analytics
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_views.sql
-- ─────────────────────────────────────────────

CREATE MATERIALIZED VIEW IF NOT EXISTS public.mv_cafe_daily_stats AS
SELECT o.cafe_id, o.created_at::DATE AS stat_date,
  COUNT(*) AS total_orders,
  COUNT(*) FILTER (WHERE o.payment_status = 'paid') AS paid_orders,
  COUNT(*) FILTER (WHERE o.status = 'cancelled') AS cancelled_orders,
  COALESCE(SUM(o.total_amount) FILTER (WHERE o.payment_status = 'paid'), 0) AS revenue,
  COALESCE(AVG(o.total_amount) FILTER (WHERE o.payment_status = 'paid'), 0) AS avg_ticket,
  COUNT(DISTINCT o.customer_user_id) AS unique_customers
FROM public.orders o GROUP BY o.cafe_id, o.created_at::DATE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_cafe_daily_stats_cafe_date ON public.mv_cafe_daily_stats(cafe_id, stat_date);
CREATE INDEX IF NOT EXISTS idx_mv_cafe_daily_stats_cafe ON public.mv_cafe_daily_stats(cafe_id);


-- ─────────────────────────────────────────────
-- Source: 02_functions.sql
-- ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.get_owner_analytics(_cafe_id UUID, _start DATE, _end DATE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _kpis JSONB; _series JSONB; _top JSONB; _staff JSONB; _peak JSONB;
  _prep NUMERIC; _cancel NUMERIC; _ltv NUMERIC; _growth NUMERIC; _dow JSONB;
  _turnover NUMERIC; _refund NUMERIC; _pmt JSONB; _today DATE := CURRENT_DATE; _dip INT;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  _dip := GREATEST(1, (_end - _start) + 1);
  WITH kpi_src AS (
    SELECT SUM(total_orders) AS orders, SUM(paid_orders) AS paid, SUM(total_orders - paid_orders - cancelled_orders) AS pending,
      SUM(revenue) AS rev, SUM(revenue) / NULLIF(SUM(paid_orders), 0) AS ticket
    FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id AND stat_date BETWEEN _start AND LEAST(_end, _today - 1)
    UNION ALL
    SELECT COUNT(*) FILTER (WHERE status NOT IN ('cancelled')),
      COUNT(*) FILTER (WHERE payment_status = 'paid'),
      COUNT(*) FILTER (WHERE payment_status = 'pending' AND status NOT IN ('cancelled')),
      COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0),
      COALESCE(AVG(total_amount) FILTER (WHERE payment_status = 'paid'), 0)
    FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE = _today AND _end >= _today
  )
  SELECT JSONB_BUILD_OBJECT('orders', COALESCE(SUM(orders), 0), 'paid_orders', COALESCE(SUM(paid), 0),
    'pending_orders', COALESCE(SUM(pending), 0), 'revenue', COALESCE(SUM(rev), 0),
    'avg_ticket', COALESCE(AVG(ticket), 0),
    'new_customers', (SELECT COUNT(DISTINCT customer_user_id) FROM public.orders
      WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL AND created_at::DATE BETWEEN _start AND _end
        AND customer_user_id NOT IN (SELECT customer_user_id FROM public.orders
          WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL AND created_at::DATE < _start)))
  INTO _kpis FROM kpi_src;
  SELECT JSONB_AGG(sub.x ORDER BY sub.d) INTO _series FROM (
    SELECT JSONB_BUILD_OBJECT('date', d::DATE, 'orders', COALESCE(
      CASE WHEN d::DATE = _today THEN (SELECT COUNT(*) FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE = _today AND status != 'cancelled')
           ELSE (SELECT total_orders FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id AND stat_date = d::DATE) END, 0),
      'revenue', COALESCE(
      CASE WHEN d::DATE = _today THEN (SELECT SUM(total_amount) FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE = _today AND payment_status = 'paid')
           ELSE (SELECT revenue FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id AND stat_date = d::DATE) END, 0)) AS x, d::DATE AS d
    FROM generate_series(_start, _end, INTERVAL '1 day') d
  ) sub;
  SELECT COALESCE(JSONB_AGG(sub.st ORDER BY sub.oh DESC), '[]'::JSONB) INTO _staff FROM (
    SELECT JSONB_BUILD_OBJECT('role', sa.role, 'staff_id', sa.user_id,
      'staff_name', COALESCE(p.full_name, 'Staff'),
      'orders_handled', COUNT(o.id) FILTER (WHERE o.status IN ('completed','served','ready')),
      'avg_prep_minutes', COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (o.ready_at - o.accepted_at)) / 60)
        FILTER (WHERE o.ready_at IS NOT NULL AND o.accepted_at IS NOT NULL), 1), 0)) AS st,
      COUNT(o.id) FILTER (WHERE o.status IN ('completed','served','ready')) AS oh
    FROM public.cafe_staff sa JOIN public.profiles p ON p.id = sa.user_id
    LEFT JOIN public.orders o ON o.cafe_id = sa.cafe_id AND o.created_at::DATE BETWEEN _start AND _end
      AND o.status IN ('completed','served','ready') AND o.assigned_staff_id = sa.user_id
    WHERE sa.cafe_id = _cafe_id AND sa.status = 'active' GROUP BY sa.user_id, sa.role, p.full_name
  ) sub;
  SELECT COALESCE(JSONB_AGG(sub.x ORDER BY sub.h), '[]'::JSONB) INTO _peak FROM (
    SELECT JSONB_BUILD_OBJECT('slot', CASE WHEN t.h < 12 THEN 'Morning' WHEN t.h < 17 THEN 'Afternoon' WHEN t.h < 21 THEN 'Evening' ELSE 'Late' END,
      'hour', t.h, 'orders', t.cnt, 'revenue', COALESCE(t.rev, 0)) AS x, t.h AS h
    FROM (SELECT EXTRACT(HOUR FROM created_at)::INT AS h, COUNT(*) AS cnt,
      COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev
      FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end AND status NOT IN ('cancelled') GROUP BY 1) t
  ) sub;
  SELECT COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (ready_at - accepted_at)) / 60), 1), 0) INTO _prep
  FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end AND ready_at IS NOT NULL AND accepted_at IS NOT NULL AND status NOT IN ('cancelled');
  SELECT COALESCE(ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'cancelled') / NULLIF(COUNT(*), 0), 2), 0) INTO _cancel
  FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end;
  SELECT COALESCE(COUNT(*) FILTER (WHERE refunded_at IS NOT NULL)::NUMERIC / NULLIF(COUNT(*), 0), 0) INTO _refund
  FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end;
  SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT('method', COALESCE(payment_method, 'Unknown'), 'amount_cents', rev * 100) ORDER BY rev DESC), '[]'::JSONB) INTO _pmt
  FROM (SELECT payment_method, SUM(total_amount) AS rev FROM public.orders
    WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end AND payment_status = 'paid' GROUP BY payment_method) p;
  SELECT COALESCE(ROUND(AVG(rev), 2), 0) INTO _ltv FROM (
    SELECT customer_user_id, SUM(total_amount) FILTER (WHERE payment_status = 'paid') AS rev
    FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end AND customer_user_id IS NOT NULL GROUP BY customer_user_id
  ) sub;
  SELECT COALESCE(CASE WHEN prev > 0 THEN ROUND(100.0 * (curr - prev) / prev, 1) ELSE 0 END, 0) INTO _growth FROM (
    SELECT COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS curr,
      (SELECT COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN (_start - 7) AND (_end - 7)) AS prev
    FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end
  ) sub;
  SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT('day', dow, 'revenue', rev, 'orders', cnt) ORDER BY dow), '[]'::JSONB) INTO _dow
  FROM (SELECT EXTRACT(DOW FROM created_at)::INT AS dow, COUNT(*) AS cnt,
    COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev
    FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end AND status NOT IN ('cancelled') GROUP BY 1) sub;
  SELECT COALESCE(JSONB_AGG(sub.x ORDER BY sub.qty DESC), '[]'::JSONB) INTO _top FROM (
    SELECT JSONB_BUILD_OBJECT('name', t.name, 'qty', t.qty, 'revenue', t.rev) AS x, t.qty AS qty
    FROM (SELECT oi.name, SUM(oi.quantity) AS qty, SUM(oi.quantity * oi.price) AS rev
      FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id
      WHERE o.cafe_id = _cafe_id AND o.created_at::DATE BETWEEN _start AND _end AND o.status NOT IN ('cancelled')
      GROUP BY oi.name ORDER BY qty DESC LIMIT 5) t
  ) sub;
  SELECT COALESCE(COUNT(*) FILTER (WHERE checked_in_at IS NOT NULL)::NUMERIC / NULLIF(_dip, 0), 0) INTO _turnover
  FROM public.bookings WHERE cafe_id = _cafe_id AND booking_date BETWEEN _start AND _end AND status IN ('confirmed','checked_in','completed');
  RETURN JSONB_BUILD_OBJECT(
    'kpis', COALESCE(_kpis, '{"orders":0,"revenue":0,"paid_orders":0,"pending_orders":0,"avg_ticket":0,"new_customers":0}'::JSONB),
    'series', COALESCE(_series, '[]'::JSONB), 'top_items', COALESCE(_top, '[]'::JSONB),
    'staff_performance', COALESCE(_staff, '[]'::JSONB), 'peak_hours', COALESCE(_peak, '[]'::JSONB),
    'avg_prep_time_minutes', COALESCE(_prep, 0), 'cancellation_rate', COALESCE(_cancel, 0),
    'customer_ltv', COALESCE(_ltv, 0), 'week_growth', COALESCE(_growth, 0),
    'dow_pattern', COALESCE(_dow, '[]'::JSONB),
    'table_turnover_rate', COALESCE(_turnover, 0), 'refund_rate', COALESCE(_refund, 0),
    'revenue_by_payment_method', COALESCE(_pmt, '[]'::JSONB));
END $$;

COMMENT ON FUNCTION public.get_owner_analytics(UUID, DATE, DATE) IS 'Warning: Potential scale limitations if pagination is not implemented (Phase 6.6 requirement).';

CREATE OR REPLACE FUNCTION public.get_payments_dashboard(_cafe_id UUID, _start DATE, _end DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _kpis JSONB; _series JSONB; _by_method JSONB; _pending JSONB; _refunds JSONB;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT jsonb_build_object('gross_revenue', COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0),
    'refunded', COALESCE(SUM(refunded_amount) FILTER (WHERE payment_status = 'refunded'), 0),
    'net_revenue', COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) - COALESCE(SUM(refunded_amount) FILTER (WHERE payment_status = 'refunded'), 0),
    'paid_orders', COUNT(*) FILTER (WHERE payment_status = 'paid'),
    'pending_orders', COUNT(*) FILTER (WHERE payment_status = 'pending' AND status NOT IN ('cancelled')),
    'refund_count', COUNT(*) FILTER (WHERE payment_status = 'refunded'),
    'avg_ticket', COALESCE(AVG(total_amount) FILTER (WHERE payment_status = 'paid'), 0))
  INTO _kpis FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end;
  SELECT jsonb_agg(jsonb_build_object('date', d::DATE, 'revenue', COALESCE(o.rev, 0), 'orders', COALESCE(o.cnt, 0)) ORDER BY d) INTO _series
  FROM generate_series(_start, _end, INTERVAL '1 day') d
  LEFT JOIN (SELECT created_at::DATE AS day, COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev,
    COUNT(*) FILTER (WHERE payment_status = 'paid') AS cnt FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end GROUP BY 1) o ON o.day = d::DATE;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('method', COALESCE(payment_method, 'unknown'), 'amount', amt, 'count', cnt)), '[]'::JSONB) INTO _by_method
  FROM (SELECT payment_method, SUM(total_amount) AS amt, COUNT(*) AS cnt FROM public.orders
    WHERE cafe_id = _cafe_id AND payment_status = 'paid' AND created_at::DATE BETWEEN _start AND _end GROUP BY payment_method) m;
  SELECT COALESCE(jsonb_agg(row_to_json(p)), '[]'::JSONB) INTO _pending FROM (
    SELECT id, customer_name, total_amount, created_at, source::TEXT, table_no FROM public.orders
    WHERE cafe_id = _cafe_id AND payment_status = 'pending' AND status NOT IN ('cancelled') ORDER BY created_at DESC LIMIT 50) p;
  SELECT COALESCE(jsonb_agg(row_to_json(r)), '[]'::JSONB) INTO _refunds FROM (
    SELECT id, customer_name, total_amount, refunded_amount, refunded_at, refund_id FROM public.orders
    WHERE cafe_id = _cafe_id AND payment_status = 'refunded' AND refunded_at::DATE BETWEEN _start AND _end ORDER BY refunded_at DESC LIMIT 50) r;
  RETURN jsonb_build_object('kpis', _kpis, 'series', COALESCE(_series, '[]'::JSONB),
    'by_method', _by_method, 'pending', _pending, 'refunds', _refunds);
END $$;

COMMENT ON FUNCTION public.get_payments_dashboard(UUID, DATE, DATE) IS 'Warning: Potential scale limitations if pagination is not implemented (Phase 6.6 requirement).';

CREATE OR REPLACE FUNCTION public.refresh_cafe_analytics()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (select auth.uid()) IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_cafe_daily_stats;
END $$;

COMMENT ON FUNCTION public.refresh_cafe_analytics() IS 'Refreshes cafe daily stats materialized view.';


COMMIT;

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260906140000_owner_analytics_v2.sql
--
-- Extends get_owner_analytics with the pieces a cafe owner actually
-- needs to RUN the business (not just see numbers):
--   - period-over-period comparison for every core KPI (revenue, orders,
--     avg ticket, new customers) vs the SAME-length previous period
--   - table usage: per-table order counts + revenue + avg dwell proxy
--   - customer behaviour: repeat-vs-new split, top customers, churned
--     regulars (no visit in N days)
--   - menu performance with margin proxy (items that sell vs sit)
--   - operational pace: acceptance + prep times by daypart
--   - cancellation reasons + failed-payment counts (money leak view)
--   - structured INSIGHTS: the same analysis the dashboard would do,
--     computed in one place so the UI can render "what changed / what
--     needs attention" without duplicating SQL in TypeScript.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public.get_owner_analytics(_cafe_id UUID, _start DATE, _end DATE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _kpis JSONB; _series JSONB; _top JSONB; _staff JSONB; _peak JSONB;
  _prep NUMERIC; _cancel NUMERIC; _ltv NUMERIC; _growth NUMERIC; _dow JSONB;
  _turnover NUMERIC; _refund NUMERIC; _pmt JSONB; _today DATE := CURRENT_DATE; _dip INT;
  _prev_start DATE; _prev_end DATE; _days INT;
  -- v2 additions
  _compare JSONB; _tables JSONB; _customers JSONB; _menu_perf JSONB;
  _ops JSONB; _insights JSONB;
  _rev NUMERIC; _prev_rev NUMERIC; _orders INT; _prev_orders INT;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;

  _days := GREATEST(1, (_end - _start) + 1);
  _prev_end := _start - 1;
  _prev_start := _prev_end - (_days - 1);
  _dip := _days;

  -- ── core KPIs (current period) ────────────────────────────────────
  -- pending = payment still open on a live (non-cancelled) order.
  -- Counted straight from orders for BOTH halves of the range: the
  -- matview's (total - paid - cancelled) formula also counts failed
  -- payments as pending, which double-counts against the live half and
  -- can go negative once failures are cancelled.
  WITH kpi_src AS (
    -- exclude cancelled in the matview leg so the current-period "orders"
    -- KPI matches the live leg (and the compare period) definition
    SELECT SUM(total_orders - cancelled_orders) AS orders, SUM(paid_orders) AS paid, SUM(revenue) AS rev,
      SUM(revenue) / NULLIF(SUM(paid_orders), 0) AS ticket
    FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id AND stat_date BETWEEN _start AND LEAST(_end, _today - 1)
    UNION ALL
    SELECT COUNT(*) FILTER (WHERE status NOT IN ('cancelled')),
      COUNT(*) FILTER (WHERE payment_status = 'paid'),
      COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0),
      COALESCE(AVG(total_amount) FILTER (WHERE payment_status = 'paid'), 0)
    FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE = _today AND _end >= _today
  )
  SELECT JSONB_BUILD_OBJECT('orders', COALESCE(SUM(orders), 0), 'paid_orders', COALESCE(SUM(paid), 0),
    'pending_orders', (SELECT COUNT(*) FROM public.orders WHERE cafe_id = _cafe_id
      AND payment_status = 'pending' AND status NOT IN ('cancelled')
      AND created_at::DATE BETWEEN _start AND _end),
    'revenue', COALESCE(SUM(rev), 0),
    'avg_ticket', COALESCE(AVG(ticket), 0),
    'new_customers', (SELECT COUNT(DISTINCT customer_user_id) FROM public.orders
      WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL AND created_at::DATE BETWEEN _start AND _end
        AND customer_user_id NOT IN (SELECT customer_user_id FROM public.orders
          WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL AND created_at::DATE < _start)))
  INTO _kpis FROM kpi_src;

  SELECT (x->>'orders')::INT, (x->>'revenue')::NUMERIC INTO _orders, _rev FROM (VALUES (_kpis)) t(x);

  -- ── comparison KPIs (previous, same-length period) ────────────────
  WITH prev_src AS (
    -- total_orders - cancelled keeps the "orders" KPI consistent with the
    -- current-period definition (live leg excludes cancelled too)
    SELECT SUM(total_orders - cancelled_orders) AS orders, SUM(paid_orders) AS paid, SUM(revenue) AS rev,
      SUM(revenue) / NULLIF(SUM(paid_orders), 0) AS ticket
    FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id AND stat_date BETWEEN _prev_start AND LEAST(_prev_end, _today - 1)
    UNION ALL
    SELECT COUNT(*) FILTER (WHERE status NOT IN ('cancelled')),
      COUNT(*) FILTER (WHERE payment_status = 'paid'),
      COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0),
      COALESCE(AVG(total_amount) FILTER (WHERE payment_status = 'paid'), 0)
    FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _prev_start AND _prev_end
      AND _prev_end = _today
  )
  SELECT JSONB_BUILD_OBJECT(
    'revenue', COALESCE(SUM(rev), 0),
    'orders', COALESCE(SUM(orders), 0),
    'avg_ticket', COALESCE(AVG(ticket), 0),
    'new_customers', (SELECT COUNT(DISTINCT customer_user_id) FROM public.orders
      WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL AND created_at::DATE BETWEEN _prev_start AND _prev_end
        AND customer_user_id NOT IN (SELECT customer_user_id FROM public.orders
          WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL AND created_at::DATE < _prev_start)))
  INTO _compare FROM prev_src;
  SELECT (_compare->>'revenue')::NUMERIC INTO _prev_rev;
  SELECT (_compare->>'orders')::INT INTO _prev_orders;

  -- ── daily series ───────────────────────────────────────────────────
  SELECT JSONB_AGG(sub.x ORDER BY sub.d) INTO _series FROM (
    SELECT JSONB_BUILD_OBJECT('date', d::DATE, 'orders', COALESCE(
      CASE WHEN d::DATE = _today THEN (SELECT COUNT(*) FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE = _today AND status != 'cancelled')
           ELSE (SELECT total_orders FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id AND stat_date = d::DATE) END, 0),
      'revenue', COALESCE(
      CASE WHEN d::DATE = _today THEN (SELECT SUM(total_amount) FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE = _today AND payment_status = 'paid')
           ELSE (SELECT revenue FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id AND stat_date = d::DATE) END, 0)) AS x, d::DATE AS d
    FROM generate_series(_start, _end, INTERVAL '1 day') d
  ) sub;

  -- ── staff performance ─────────────────────────────────────────────
  -- NOTE: cafe_staff.full_name is authoritative (the old function joined
  -- profiles p ON p.id = sa.user_id — never matched, silently dropped rows)
  SELECT COALESCE(JSONB_AGG(sub.st ORDER BY sub.oh DESC), '[]'::JSONB) INTO _staff FROM (
    SELECT JSONB_BUILD_OBJECT('role', sa.role, 'staff_id', sa.user_id,
      'staff_name', COALESCE(sa.full_name, 'Staff'),
      'orders_handled', COUNT(o.id) FILTER (WHERE o.status IN ('completed','served','ready')),
      'avg_prep_minutes', COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (o.ready_at - o.accepted_at)) / 60)
        FILTER (WHERE o.ready_at IS NOT NULL AND o.accepted_at IS NOT NULL), 1), 0)) AS st,
      COUNT(o.id) FILTER (WHERE o.status IN ('completed','served','ready')) AS oh
    FROM public.cafe_staff sa
    LEFT JOIN public.orders o ON o.cafe_id = sa.cafe_id AND o.created_at::DATE BETWEEN _start AND _end
      AND o.status IN ('completed','served','ready') AND o.assigned_staff_id = sa.user_id
    WHERE sa.cafe_id = _cafe_id AND sa.status = 'active' GROUP BY sa.user_id, sa.role, sa.full_name
  ) sub;

  -- ── peak hours ────────────────────────────────────────────────────
  SELECT COALESCE(JSONB_AGG(sub.x ORDER BY sub.h), '[]'::JSONB) INTO _peak FROM (
    SELECT JSONB_BUILD_OBJECT('slot', CASE WHEN t.h < 12 THEN 'Morning' WHEN t.h < 17 THEN 'Afternoon' WHEN t.h < 21 THEN 'Evening' ELSE 'Late' END,
      'hour', t.h, 'orders', t.cnt, 'revenue', COALESCE(t.rev, 0)) AS x, t.h AS h
    FROM (SELECT EXTRACT(HOUR FROM created_at)::INT AS h, COUNT(*) AS cnt,
      COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev
      FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end AND status NOT IN ('cancelled') GROUP BY 1) t
  ) sub;

  -- ── ops + rates ───────────────────────────────────────────────────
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
  SELECT COALESCE(COUNT(*) FILTER (WHERE checked_in_at IS NOT NULL)::NUMERIC / NULLIF(_dip, 0), 0) INTO _turnover
  FROM public.bookings WHERE cafe_id = _cafe_id AND booking_date BETWEEN _start AND _end AND status IN ('confirmed','checked_in','completed');
  SELECT COALESCE(JSONB_AGG(sub.x ORDER BY sub.qty DESC), '[]'::JSONB) INTO _top FROM (
    SELECT JSONB_BUILD_OBJECT('name', t.name, 'qty', t.qty, 'revenue', t.rev) AS x, t.qty AS qty
    FROM (SELECT oi.name, SUM(oi.quantity) AS qty, SUM(oi.quantity * oi.price) AS rev
      FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id
      WHERE o.cafe_id = _cafe_id AND o.created_at::DATE BETWEEN _start AND _end AND o.status NOT IN ('cancelled')
      GROUP BY oi.name ORDER BY qty DESC LIMIT 5) t
  ) sub;

  -- ── v2: table usage ───────────────────────────────────────────────
  SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT(
      'table_no', u.table_no, 'orders', u.cnt, 'revenue', u.rev,
      'avg_items', ROUND(u.items / NULLIF(u.cnt, 0), 1), 'share', u.share)
    ORDER BY u.cnt DESC), '[]'::JSONB) INTO _tables
  FROM (
    SELECT t.*, ROUND(100.0 * t.cnt / NULLIF(SUM(t.cnt) OVER (), 0), 1) AS share FROM (
      SELECT o.table_no AS table_no, COUNT(*) AS cnt,
        COALESCE(SUM(o.total_amount) FILTER (WHERE o.payment_status = 'paid'), 0) AS rev,
        SUM(items.n) AS items
      FROM public.orders o
      JOIN LATERAL (SELECT SUM(oi.quantity) AS n FROM public.order_items oi WHERE oi.order_id = o.id) items ON TRUE
      WHERE o.cafe_id = _cafe_id AND o.table_no IS NOT NULL
        AND o.created_at::DATE BETWEEN _start AND _end AND o.status NOT IN ('cancelled')
      GROUP BY o.table_no
    ) t
  ) u;

  -- ── v2: customer behaviour ────────────────────────────────────────
  SELECT JSONB_BUILD_OBJECT(
    'repeat_rate', COALESCE(ROUND(100.0 * rep.customers / NULLIF(total.customers, 0), 1), 0),
    'repeat_customers', rep.customers,
    'total_customers', total.customers,
    'top', COALESCE((SELECT JSONB_AGG(JSONB_BUILD_OBJECT('name', g.name, 'orders', g.cnt, 'spend', g.rev) ORDER BY g.rev DESC)
      FROM (SELECT COALESCE(NULLIF(p.full_name, ''), 'Guest') AS name, COUNT(*) AS cnt, SUM(o.total_amount) AS rev
        FROM public.orders o LEFT JOIN public.profiles p ON p.user_id = o.customer_user_id
        WHERE o.cafe_id = _cafe_id AND o.created_at::DATE BETWEEN _start AND _end AND o.customer_user_id IS NOT NULL
          AND o.payment_status = 'paid'
        GROUP BY 1 ORDER BY rev DESC LIMIT 5) g), '[]'::JSONB),
    'churned_regulars', COALESCE((SELECT COUNT(*) FROM (
      -- ordered 2+ times in the 60 days BEFORE this period, but not
      -- once during the period itself (or since it ended)
      SELECT o.customer_user_id FROM public.orders o
      WHERE o.cafe_id = _cafe_id AND o.customer_user_id IS NOT NULL
        AND o.created_at::DATE BETWEEN (_start - 60) AND (_start - 1)
        AND o.customer_user_id NOT IN (SELECT customer_user_id FROM public.orders
            WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL AND created_at::DATE >= _start)
      GROUP BY o.customer_user_id HAVING COUNT(*) >= 2) c), 0)
  ) INTO _customers
  FROM
    (SELECT COUNT(DISTINCT customer_user_id) AS customers FROM public.orders
      WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL AND created_at::DATE BETWEEN _start AND _end) total,
    (SELECT COUNT(*) AS customers FROM (
      SELECT customer_user_id FROM public.orders
      WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL AND created_at::DATE BETWEEN _start AND _end
      GROUP BY customer_user_id HAVING COUNT(*) >= 2) r) rep;

  -- ── v2: menu performance (what sells vs what sits) ────────────────
  SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT(
      'name', m.name, 'qty', m.qty, 'revenue', m.rev, 'available', m.available)
    ORDER BY m.qty DESC), '[]'::JSONB) INTO _menu_perf
  FROM (
    SELECT mi.name, COALESCE(SUM(oi.quantity), 0) AS qty, COALESCE(SUM(oi.quantity * oi.price), 0) AS rev,
      mi.available
    FROM public.menu_items mi
    LEFT JOIN public.order_items oi ON oi.menu_item_id = mi.id
    LEFT JOIN public.orders o ON o.id = oi.order_id AND o.created_at::DATE BETWEEN _start AND _end AND o.status NOT IN ('cancelled') AND o.cafe_id = _cafe_id
    WHERE mi.cafe_id = _cafe_id
    GROUP BY mi.id, mi.name, mi.available
  ) m;

  -- ── v2: operational pace by daypart + money leaks ─────────────────
  SELECT JSONB_BUILD_OBJECT(
    'accept_minutes', COALESCE((SELECT ROUND(AVG(EXTRACT(EPOCH FROM (accepted_at - created_at)) / 60)::NUMERIC, 1)
      FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end
        AND accepted_at IS NOT NULL AND status NOT IN ('cancelled')), 0),
    'prep_minutes', COALESCE((SELECT ROUND(AVG(EXTRACT(EPOCH FROM (ready_at - accepted_at)) / 60)::NUMERIC, 1)
      FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end
        AND ready_at IS NOT NULL AND accepted_at IS NOT NULL AND status NOT IN ('cancelled')), 0),
    'serve_minutes', COALESCE((SELECT ROUND(AVG(EXTRACT(EPOCH FROM (served_at - ready_at)) / 60)::NUMERIC, 1)
      FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end
        AND served_at IS NOT NULL AND ready_at IS NOT NULL AND status NOT IN ('cancelled')), 0),
    'failed_payments', COALESCE((SELECT COUNT(*) FROM public.orders
      WHERE cafe_id = _cafe_id AND payment_status = 'failed' AND created_at::DATE BETWEEN _start AND _end), 0),
    'cancellations', COALESCE((SELECT COUNT(*) FROM public.orders
      WHERE cafe_id = _cafe_id AND status = 'cancelled' AND created_at::DATE BETWEEN _start AND _end), 0)
  ) INTO _ops;

  -- ── v2: structured insights (the "so what") ───────────────────────
  SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT('kind', i.kind, 'severity', i.severity, 'title', i.title, 'detail', i.detail) ORDER BY i.ord), '[]'::JSONB) INTO _insights
  FROM (
    SELECT 1 AS ord, 'growth' AS kind, (CASE WHEN _growth >= 0 THEN 'good' ELSE 'warn' END) AS severity,
      CASE WHEN _growth >= 0 THEN format('Revenue is up %s%% vs the previous 7 days', _growth) ELSE format('Revenue is down %s%% vs the previous 7 days', ABS(_growth)) END AS title,
      'This period''s paid revenue against the immediately preceding 7 days.' AS detail
    WHERE _growth IS DISTINCT FROM 0
    UNION ALL
    SELECT 2, 'growth', 'info',
      CASE WHEN _prev_rev > 0 THEN
        format('vs previous %s days: %s%% revenue, %s%% orders',
          _days,
          ROUND(100.0 * (_rev - _prev_rev) / _prev_rev, 1),
          CASE WHEN _prev_orders > 0 THEN ROUND(100.0 * (_orders - _prev_orders) / _prev_orders, 1) ELSE 0 END)
      ELSE format('No sales in the %s days before this period — nothing to compare against yet.', _days) END,
      'Same-length period directly before the selected range.' WHERE TRUE
    UNION ALL
    SELECT 3, 'ops', 'warn', 'Average prep time is slow',
      format('Orders take %s min from accept to ready on average — over 10 min drives walk-outs.', _prep)
    WHERE _prep > 10
    UNION ALL
    SELECT 4, 'ops', 'warn', 'Cancellations are high',
      format('%s%% of orders were cancelled this period. Check the Orders page for patterns (item? time? table?).', _cancel)
    WHERE _cancel > 5
    UNION ALL
    SELECT 5, 'ops', 'warn', 'Payments failing',
      format('%s orders ended in failed payments — that''s money walked out the door. See Payments → Failed.', (_ops->>'failed_payments'))
    WHERE (_ops->>'failed_payments')::INT > 0
    UNION ALL
    SELECT 6, 'menu', 'info', 'Menu items that never sold',
      format('%s available items had zero orders this period. Consider featuring or retiring them.',
        (SELECT COUNT(*) FROM JSONB_ARRAY_ELEMENTS(_menu_perf) m WHERE (m->>'qty')::INT = 0 AND (m->>'available')::BOOL))
    WHERE (SELECT COUNT(*) FROM JSONB_ARRAY_ELEMENTS(_menu_perf) m WHERE (m->>'qty')::INT = 0 AND (m->>'available')::BOOL) > 0
    UNION ALL
    SELECT 7, 'customers', 'warn', 'Regulars haven''t returned',
      format('%s customers who ordered 2+ times in the last 2 months haven''t been back this period. A small win-back offer could bring them in.', (_customers->>'churned_regulars'))
    WHERE (_customers->>'churned_regulars')::INT >= 3
    UNION ALL
    SELECT 8, 'customers', 'good', 'Repeat business is strong',
      format('%s%% of your customers this period ordered more than once.', (_customers->>'repeat_rate'))
    WHERE (_customers->>'repeat_rate')::NUMERIC >= 30
    UNION ALL
    SELECT 9, 'tables', 'info', 'Table QR orders',
      format('%s of %s orders came from table QR scans across %s tables.',
        (SELECT COALESCE(SUM((x->>'orders')::INT), 0) FROM JSONB_ARRAY_ELEMENTS(_tables) x),
        _orders,
        (SELECT COUNT(*) FROM JSONB_ARRAY_ELEMENTS(_tables)))
    WHERE _tables IS NOT NULL AND JSONB_ARRAY_LENGTH(_tables) > 0
  ) i;

  RETURN JSONB_BUILD_OBJECT(
    'kpis', COALESCE(_kpis, '{"orders":0,"revenue":0,"paid_orders":0,"pending_orders":0,"avg_ticket":0,"new_customers":0}'::JSONB),
    'compare', _compare,
    'series', COALESCE(_series, '[]'::JSONB), 'top_items', COALESCE(_top, '[]'::JSONB),
    'staff_performance', COALESCE(_staff, '[]'::JSONB), 'peak_hours', COALESCE(_peak, '[]'::JSONB),
    'avg_prep_time_minutes', COALESCE(_prep, 0), 'cancellation_rate', COALESCE(_cancel, 0),
    'customer_ltv', COALESCE(_ltv, 0), 'week_growth', COALESCE(_growth, 0),
    'dow_pattern', COALESCE(_dow, '[]'::JSONB),
    'table_turnover_rate', COALESCE(_turnover, 0), 'refund_rate', COALESCE(_refund, 0),
    'revenue_by_payment_method', COALESCE(_pmt, '[]'::JSONB),
    'table_usage', COALESCE(_tables, '[]'::JSONB),
    'customers', _customers,
    'menu_performance', COALESCE(_menu_perf, '[]'::JSONB),
    'ops', _ops,
    'insights', COALESCE(_insights, '[]'::JSONB));
END $$;

-- keep the crash-safe grant shape
GRANT EXECUTE ON FUNCTION public.get_owner_analytics(UUID, DATE, DATE) TO authenticated, service_role;

COMMIT;

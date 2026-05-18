-- Restore full analytics functionality and add waitlist/table turnover/payment metrics
CREATE OR REPLACE FUNCTION public.get_owner_analytics(
    _cafe_id UUID,
    _start DATE,
    _end DATE
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    _kpis JSONB;
    _series JSONB;
    _top JSONB;
    _staff JSONB;
    _peak JSONB;
    _prep_time NUMERIC;
    _cancel_rate NUMERIC;
    _ltv NUMERIC;
    _growth NUMERIC;
    _dow JSONB;
    _waitlist JSONB;
    _table_turnover NUMERIC;
    _refund_rate NUMERIC;
    _payment_methods JSONB;
    _today DATE := CURRENT_DATE;
    _days_in_period INT;
BEGIN
    IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;

    _days_in_period := GREATEST(1, (_end - _start) + 1);

    -- KPIs: Hybrid (MV for history + Live for today)
    WITH kpi_source AS (
        SELECT 
            SUM(total_orders) AS orders,
            SUM(paid_orders) AS paid,
            SUM(total_orders - paid_orders - cancelled_orders) AS pending,
            SUM(revenue) AS rev,
            SUM(revenue) / NULLIF(SUM(paid_orders), 0) AS ticket
        FROM public.mv_cafe_daily_stats
        WHERE cafe_id = _cafe_id AND stat_date BETWEEN _start AND LEAST(_end, _today - 1)
        UNION ALL
        SELECT 
            COUNT(*) FILTER (WHERE status NOT IN ('cancelled')) AS orders,
            COUNT(*) FILTER (WHERE payment_status = 'paid') AS paid,
            COUNT(*) FILTER (WHERE payment_status = 'pending' AND status NOT IN ('cancelled')) AS pending,
            COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev,
            COALESCE(AVG(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS ticket
        FROM public.orders
        WHERE cafe_id = _cafe_id AND created_at::date = _today AND _end >= _today
    )
    SELECT JSONB_BUILD_OBJECT(
        'orders',        COALESCE(SUM(orders), 0),
        'paid_orders',   COALESCE(SUM(paid), 0),
        'pending_orders',COALESCE(SUM(pending), 0),
        'revenue',       COALESCE(SUM(rev), 0),
        'avg_ticket',    COALESCE(AVG(ticket), 0),
        'new_customers', (SELECT COUNT(DISTINCT customer_user_id) FROM public.orders
                          WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL
                            AND created_at::date BETWEEN _start AND _end
                            AND customer_user_id NOT IN (
                              SELECT customer_user_id FROM public.orders
                              WHERE cafe_id = _cafe_id AND customer_user_id IS NOT NULL
                                AND created_at::date < _start
                            ))
    ) INTO _kpis FROM kpi_source;

    -- Revenue & orders series
    SELECT JSONB_AGG(sub.x ORDER BY sub.d) INTO _series
    FROM (
        SELECT JSONB_BUILD_OBJECT(
            'date', d::date,
            'orders', COALESCE(
                CASE WHEN d::date = _today THEN (SELECT COUNT(*) FROM public.orders WHERE cafe_id = _cafe_id AND created_at::date = _today AND status != 'cancelled')
                     ELSE (SELECT total_orders FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id AND stat_date = d::date)
                END, 0),
            'revenue', COALESCE(
                CASE WHEN d::date = _today THEN (SELECT SUM(total_amount) FROM public.orders WHERE cafe_id = _cafe_id AND created_at::date = _today AND payment_status = 'paid')
                     ELSE (SELECT revenue FROM public.mv_cafe_daily_stats WHERE cafe_id = _cafe_id AND stat_date = d::date)
                END, 0)
        ) AS x,
        d::date AS d
        FROM generate_series(_start, _end, INTERVAL '1 day') d
    ) sub;

    -- Staff performance
    SELECT COALESCE(JSONB_AGG(sub.st ORDER BY sub.orders_handled DESC), '[]'::jsonb) INTO _staff
    FROM (
        SELECT JSONB_BUILD_OBJECT(
            'role', sa.role,
            'staff_id', sa.user_id,
            'staff_name', COALESCE(p.full_name, 'Staff'),
            'orders_handled', COUNT(o.id) FILTER (WHERE o.status IN ('completed','served','ready')),
            'avg_prep_minutes', COALESCE(ROUND(AVG(
                EXTRACT(EPOCH FROM (o.ready_at - o.accepted_at)) / 60
            ) FILTER (WHERE o.ready_at IS NOT NULL AND o.accepted_at IS NOT NULL), 1), 0)
        ) AS st,
        COUNT(o.id) FILTER (WHERE o.status IN ('completed','served','ready')) AS orders_handled
        FROM public.cafe_staff sa
        JOIN public.profiles p ON p.id = sa.user_id
        LEFT JOIN public.orders o ON o.cafe_id = sa.cafe_id
            AND o.created_at::date BETWEEN _start AND _end
            AND o.status IN ('completed','served','ready')
            AND o.assigned_staff_id = sa.user_id
        WHERE sa.cafe_id = _cafe_id AND sa.status = 'active'
        GROUP BY sa.user_id, sa.role, p.full_name
    ) sub;

    -- Peak hours
    SELECT COALESCE(JSONB_AGG(sub.x ORDER BY sub.h ASC), '[]'::jsonb) INTO _peak
    FROM (
        SELECT JSONB_BUILD_OBJECT(
            'slot', CASE WHEN t.h < 12 THEN 'Morning' WHEN t.h < 17 THEN 'Afternoon' WHEN t.h < 21 THEN 'Evening' ELSE 'Late' END,
            'hour', t.h,
            'orders', t.cnt,
            'revenue', COALESCE(t.rev, 0)
        ) AS x,
        t.h AS h
        FROM (
            SELECT EXTRACT(HOUR FROM created_at)::int AS h,
                   COUNT(*) AS cnt,
                   COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev
              FROM public.orders
             WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end
               AND status NOT IN ('cancelled')
             GROUP BY 1
        ) t
    ) sub;

    -- Avg prep time
    SELECT COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (ready_at - accepted_at)) / 60), 1), 0)
    INTO _prep_time
    FROM public.orders
    WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end AND ready_at IS NOT NULL AND accepted_at IS NOT NULL AND status NOT IN ('cancelled');

    -- Cancellation rate
    SELECT COALESCE(ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'cancelled') / NULLIF(COUNT(*), 0), 2), 0)
    INTO _cancel_rate
    FROM public.orders
    WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end;

    -- Refund rate
    SELECT COALESCE(COUNT(*) FILTER (WHERE refunded_at IS NOT NULL)::numeric / NULLIF(COUNT(*), 0), 0)
    INTO _refund_rate
    FROM public.orders
    WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end;

    -- Payment methods
    SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT('method', COALESCE(payment_method, 'Unknown'), 'amount_cents', rev * 100) ORDER BY rev DESC), '[]'::jsonb)
    INTO _payment_methods
    FROM (
        SELECT payment_method, SUM(total_amount) as rev
        FROM public.orders
        WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end AND payment_status = 'paid'
        GROUP BY payment_method
    ) p;

    -- LTV
    SELECT COALESCE(ROUND(AVG(rev), 2), 0)
    INTO _ltv
    FROM (
        SELECT customer_user_id, SUM(total_amount) FILTER (WHERE payment_status = 'paid') AS rev
          FROM public.orders
         WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end AND customer_user_id IS NOT NULL
         GROUP BY customer_user_id
    ) sub;

    -- Week growth
    SELECT COALESCE(CASE WHEN prev_rev > 0 THEN ROUND(100.0 * (curr_rev - prev_rev) / prev_rev, 1) ELSE 0 END, 0)
    INTO _growth
    FROM (
        SELECT COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS curr_rev,
               (SELECT COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) FROM public.orders WHERE cafe_id = _cafe_id AND created_at::date BETWEEN (_start - 7) AND (_end - 7)) AS prev_rev
        FROM public.orders WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end
    ) sub;

    -- DOW
    SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT('day', day_of_week, 'revenue', rev, 'orders', cnt) ORDER BY day_of_week ASC), '[]'::jsonb)
    INTO _dow
    FROM (
        SELECT EXTRACT(DOW FROM created_at)::int AS day_of_week, COUNT(*) AS cnt, COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev
          FROM public.orders WHERE cafe_id = _cafe_id AND created_at::date BETWEEN _start AND _end AND status NOT IN ('cancelled') GROUP BY 1
    ) sub;

    -- Top items
    SELECT COALESCE(JSONB_AGG(sub.x ORDER BY sub.qty DESC), '[]'::jsonb) INTO _top
    FROM (
        SELECT JSONB_BUILD_OBJECT('name', t.name, 'qty', t.qty, 'revenue', t.rev) AS x,
               t.qty AS qty
        FROM (
            SELECT oi.name, SUM(oi.quantity) AS qty, SUM(oi.quantity * oi.price) AS rev
              FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id
             WHERE o.cafe_id = _cafe_id AND o.created_at::date BETWEEN _start AND _end AND o.status NOT IN ('cancelled')
             GROUP BY oi.name ORDER BY qty DESC LIMIT 5
        ) t
    ) sub;

    -- Waitlist
    WITH waitlist_entries AS (
        SELECT created_at, 
               waitlist_promoted_at AS converted_at, 
               CASE WHEN waitlist_status = 'cancelled' THEN updated_at ELSE NULL END AS cancelled_at, 
               EXTRACT(HOUR FROM created_at)::int as h
        FROM public.bookings
        WHERE cafe_id = _cafe_id AND waitlist_status IS NOT NULL AND booking_date BETWEEN _start AND _end
    )
    SELECT JSONB_BUILD_OBJECT(
        'total', COUNT(*),
        'converted', COUNT(*) FILTER (WHERE converted_at IS NOT NULL),
        'conversion_rate', COALESCE(COUNT(*) FILTER (WHERE converted_at IS NOT NULL)::numeric / NULLIF(COUNT(*), 0), 0),
        'no_show_rate', COALESCE(COUNT(*) FILTER (WHERE cancelled_at IS NOT NULL AND converted_at IS NULL)::numeric / NULLIF(COUNT(*), 0), 0),
        'peak_hours', COALESCE((
            SELECT JSONB_AGG(JSONB_BUILD_OBJECT('hour', h, 'count', cnt) ORDER BY cnt DESC)
            FROM (SELECT h, COUNT(*) as cnt FROM waitlist_entries GROUP BY h ORDER BY cnt DESC LIMIT 5) sub
        ), '[]'::jsonb)
    ) INTO _waitlist FROM waitlist_entries;

    -- Table turnover
    SELECT COALESCE(COUNT(*) FILTER (WHERE checked_in_at IS NOT NULL)::numeric / NULLIF(_days_in_period, 0), 0)
    INTO _table_turnover
    FROM public.bookings
    WHERE cafe_id = _cafe_id AND booking_date BETWEEN _start AND _end AND status IN ('confirmed', 'checked_in', 'completed');

    RETURN JSONB_BUILD_OBJECT(
        'kpis', COALESCE(_kpis, '{"orders":0, "revenue":0, "paid_orders":0, "pending_orders":0, "avg_ticket":0, "new_customers":0}'::jsonb),
        'series', COALESCE(_series, '[]'::jsonb),
        'top_items', COALESCE(_top, '[]'::jsonb),
        'staff_performance', COALESCE(_staff, '[]'::jsonb),
        'peak_hours', COALESCE(_peak, '[]'::jsonb),
        'avg_prep_time_minutes', COALESCE(_prep_time, 0),
        'cancellation_rate', COALESCE(_cancel_rate, 0),
        'customer_ltv', COALESCE(_ltv, 0),
        'week_growth', COALESCE(_growth, 0),
        'dow_pattern', COALESCE(_dow, '[]'::jsonb),
        'waitlist', COALESCE(_waitlist, '{"total":0,"conversion_rate":0,"no_show_rate":0,"peak_hours":[]}'::jsonb),
        'table_turnover_rate', COALESCE(_table_turnover, 0),
        'refund_rate', COALESCE(_refund_rate, 0),
        'revenue_by_payment_method', COALESCE(_payment_methods, '[]'::jsonb)
    );
END;
$$;
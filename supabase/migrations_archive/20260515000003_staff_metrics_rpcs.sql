-- ============================================================
-- MIGRATION: 20260515000003_staff_metrics_rpcs.sql
-- Date: 2026-05-15
-- Purpose: Move staff metrics calculation and trend analysis to server-side RPCs.
-- ============================================================

-- 1. Helper to calculate efficiency score
CREATE OR REPLACE FUNCTION public.calculate_staff_efficiency_score(
    p_orders_processed INTEGER,
    p_avg_prep_time_seconds NUMERIC,
    p_customer_satisfaction NUMERIC
)
RETURNS INTEGER LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
    v_weights_orders NUMERIC := 0.4;
    v_weights_prep NUMERIC := 0.3;
    v_weights_satisfaction NUMERIC := 0.3;
    v_orders_score NUMERIC;
    v_prep_score NUMERIC;
    v_satisfaction_score NUMERIC;
BEGIN
    -- Normalize orders processed (hypothetical max 100)
    v_orders_score := LEAST(p_orders_processed / 100.0, 1.0) * 100.0;
    
    -- Normalize prep time (ideal 300s / 5m)
    v_prep_score := GREATEST(0, 100.0 - (p_avg_prep_time_seconds / 300.0) * 100.0);
    
    -- Customer satisfaction (0-5 scale to 0-100)
    v_satisfaction_score := COALESCE(p_customer_satisfaction, 0) * 20.0;

    RETURN ROUND(
        v_orders_score * v_weights_orders +
        v_prep_score * v_weights_prep +
        v_satisfaction_score * v_weights_satisfaction
    );
END;
$$;

-- 2. Enhanced leaderboard with trends and revenue
CREATE OR REPLACE FUNCTION public.get_staff_leaderboard_v2(
    p_cafe_id UUID,
    p_period_days INTEGER DEFAULT 7
)
RETURNS TABLE (
    staff_id UUID,
    staff_name TEXT,
    role TEXT,
    orders_processed INTEGER,
    average_preparation_time_seconds NUMERIC,
    customer_satisfaction_rating NUMERIC,
    rank BIGINT,
    efficiency_score INTEGER,
    revenue_contribution_pct NUMERIC,
    change_from_previous INTEGER,
    trend TEXT
) 
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_start_date TIMESTAMPTZ := NOW() - (p_period_days || ' days')::INTERVAL;
    v_yesterday_date DATE := (NOW() - INTERVAL '1 day')::DATE;
    v_total_revenue NUMERIC;
BEGIN
    -- 1. Calculate total revenue for the cafe in this period
    SELECT SUM(total_amount) INTO v_total_revenue
    FROM public.orders
    WHERE cafe_id = p_cafe_id
    AND created_at >= v_start_date
    AND status IN ('completed', 'ready', 'preparing', 'accepted');

    RETURN QUERY
    WITH current_metrics AS (
        -- Base leaderboard data from existing RPC logic
        SELECT 
            cs.user_id AS s_id,
            p.full_name AS s_name,
            p.role::TEXT AS s_role,
            COUNT(o.id)::INTEGER AS o_proc,
            COALESCE(AVG(EXTRACT(EPOCH FROM (o.ready_at - o.accepted_at))), 0)::NUMERIC AS a_prep,
            COALESCE(AVG(f.rating), 0)::NUMERIC AS c_sat,
            SUM(o.total_amount)::NUMERIC AS s_rev
        FROM public.cafe_staff cs
        JOIN public.profiles p ON p.id = cs.user_id
        LEFT JOIN public.orders o ON o.paid_collected_by = cs.user_id 
            AND o.cafe_id = p_cafe_id
            AND o.created_at >= v_start_date
            AND o.status IN ('completed', 'ready', 'preparing', 'accepted')
        LEFT JOIN public.customer_feedback f ON f.order_id = o.id
        WHERE cs.cafe_id = p_cafe_id
        GROUP BY cs.user_id, p.full_name, p.role
    ),
    yesterday_snapshots AS (
        -- Get yesterday's performance for trends
        SELECT 
            s.staff_id,
            (s.metrics->>'orders_processed')::INTEGER AS prev_orders
        FROM public.staff_performance_snapshots s
        WHERE s.cafe_id = p_cafe_id
        AND s.snapshot_date = v_yesterday_date
    )
    SELECT 
        m.s_id,
        m.s_name,
        m.s_role,
        m.o_proc,
        m.a_prep,
        m.c_sat,
        RANK() OVER (ORDER BY public.calculate_staff_efficiency_score(m.o_proc, m.a_prep, m.c_sat) DESC),
        public.calculate_staff_efficiency_score(m.o_proc, m.a_prep, m.c_sat),
        CASE WHEN COALESCE(v_total_revenue, 0) > 0 THEN ROUND((m.s_rev / v_total_revenue) * 100, 1) ELSE 0 END,
        COALESCE(m.o_proc - y.prev_orders, 0),
        CASE 
            WHEN (m.o_proc - y.prev_orders) > 2 THEN 'up'
            WHEN (m.o_proc - y.prev_orders) < -2 THEN 'down'
            ELSE 'stable'
        END
    FROM current_metrics m
    LEFT JOIN yesterday_snapshots y ON y.staff_id = m.s_id
    ORDER BY 8 DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_staff_leaderboard_v2(UUID, INTEGER) TO authenticated;

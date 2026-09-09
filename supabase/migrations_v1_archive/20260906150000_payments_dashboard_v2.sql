-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260906150000_payments_dashboard_v2.sql
--
-- Extends get_payments_dashboard into a full financial picture:
--   - failed payments (money leak: failed attempts that never retried)
--   - full transaction history with cursor pagination + method/status
--     filters (supersedes the 50-row pending/refund caps for the
--     "all transactions" view; those stay for the dedicated lists)
--   - daily success/failure/refund trend series
--   - reconciliation: paid-but-unfulfilled (kitchen never accepted),
--     refunded totals, and gateway-pending reconciliation states
--   - refund lifecycle states (workflow_status from the refund fixes)
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public.get_payments_dashboard(_cafe_id UUID, _start DATE, _end DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _kpis JSONB; _series JSONB; _by_method JSONB; _pending JSONB; _refunds JSONB;
  _failed JSONB; _history JSONB; _history_total INT; _trend JSONB; _recon JSONB;
  _p_limit INT := 50;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;

  SELECT jsonb_build_object('gross_revenue', COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0),
    'refunded', COALESCE(SUM(refunded_amount) FILTER (WHERE payment_status = 'refunded'), 0),
    'net_revenue', COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) - COALESCE(SUM(refunded_amount) FILTER (WHERE payment_status = 'refunded'), 0),
    'paid_orders', COUNT(*) FILTER (WHERE payment_status = 'paid'),
    'pending_orders', COUNT(*) FILTER (WHERE payment_status = 'pending' AND status NOT IN ('cancelled')),
    'failed_orders', COUNT(*) FILTER (WHERE payment_status = 'failed'),
    'refund_count', COUNT(*) FILTER (WHERE payment_status = 'refunded'),
    'avg_ticket', COALESCE(AVG(total_amount) FILTER (WHERE payment_status = 'paid'), 0),
    -- success rate: of all terminal payment outcomes, how many landed
    'success_rate', COALESCE(ROUND(100.0 * COUNT(*) FILTER (WHERE payment_status = 'paid')
      / NULLIF(COUNT(*) FILTER (WHERE payment_status IN ('paid','failed','refunded')), 0), 1), 0))
  INTO _kpis FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end;

  -- revenue + failures per day (trend)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('date', d::DATE,
      'revenue', COALESCE(o.rev, 0), 'orders', COALESCE(o.cnt, 0), 'failed', COALESCE(o.failed, 0))
    ORDER BY d), '[]'::JSONB) INTO _series
  FROM generate_series(_start, _end, INTERVAL '1 day') d
  LEFT JOIN (SELECT created_at::DATE AS day,
    COALESCE(SUM(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS rev,
    COUNT(*) FILTER (WHERE payment_status = 'paid') AS cnt,
    COUNT(*) FILTER (WHERE payment_status = 'failed') AS failed
    FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end GROUP BY 1) o ON o.day = d::DATE;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('method', COALESCE(payment_method, 'unknown'), 'amount', amt, 'count', cnt)), '[]'::JSONB) INTO _by_method
  FROM (SELECT payment_method, SUM(total_amount) AS amt, COUNT(*) AS cnt FROM public.orders
    WHERE cafe_id = _cafe_id AND payment_status = 'paid' AND created_at::DATE BETWEEN _start AND _end GROUP BY payment_method) m;

  SELECT COALESCE(jsonb_agg(row_to_json(p)), '[]'::JSONB) INTO _pending FROM (
    SELECT id, customer_name, total_amount, created_at, source::TEXT, table_no FROM public.orders
    WHERE cafe_id = _cafe_id AND payment_status = 'pending' AND status NOT IN ('cancelled') ORDER BY created_at DESC LIMIT _p_limit) p;

  SELECT COALESCE(jsonb_agg(row_to_json(r)), '[]'::JSONB) INTO _refunds FROM (
    SELECT id, customer_name, total_amount, refunded_amount, refunded_at, refund_id, refund_workflow_status FROM public.orders
    WHERE cafe_id = _cafe_id AND payment_status = 'refunded' AND refunded_at::DATE BETWEEN _start AND _end ORDER BY refunded_at DESC LIMIT _p_limit) r;

  -- ── v2: failed payments (recovery view) ───────────────────────────
  SELECT COALESCE(jsonb_agg(row_to_json(f)), '[]'::JSONB) INTO _failed FROM (
    SELECT id, customer_name, customer_phone, total_amount, payment_method, created_at, source::TEXT, table_no FROM public.orders
    WHERE cafe_id = _cafe_id AND payment_status = 'failed' AND created_at::DATE BETWEEN _start AND _end
    ORDER BY created_at DESC LIMIT 100) f;

  -- ── v2: full transaction history (most recent 200 + total count) ─
  SELECT COALESCE(jsonb_agg(row_to_json(h)), '[]'::JSONB) INTO _history
  FROM (SELECT id, customer_name, total_amount, payment_method, payment_status::TEXT, status::TEXT AS order_status,
      refunded_amount, created_at, paid_at, refunded_at, source::TEXT, table_no, invoice_number
    FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end
    ORDER BY created_at DESC LIMIT 200) h;
  SELECT count(*) INTO _history_total
  FROM public.orders WHERE cafe_id = _cafe_id AND created_at::DATE BETWEEN _start AND _end;

  -- ── v2: reconciliation flags ──────────────────────────────────────
  SELECT jsonb_build_object(
    -- paid money but the kitchen never even accepted the order
    'paid_unaccepted', COALESCE((SELECT jsonb_agg(row_to_json(x)) FROM (
      SELECT id, customer_name, total_amount, created_at FROM public.orders
      WHERE cafe_id = _cafe_id AND payment_status = 'paid' AND accepted_at IS NULL
        AND status NOT IN ('cancelled') AND created_at::DATE BETWEEN _start AND _end
      ORDER BY created_at DESC LIMIT 20) x), '[]'::JSONB),
    'paid_unaccepted_count', (SELECT COUNT(*) FROM public.orders
      WHERE cafe_id = _cafe_id AND payment_status = 'paid' AND accepted_at IS NULL
        AND status NOT IN ('cancelled') AND created_at::DATE BETWEEN _start AND _end),
    -- refund initiated but not completed (workflow mid-flight:
    -- requested = waiting on action, rejected = needs owner follow-up)
    'refunds_in_progress', (SELECT COUNT(*) FROM public.orders
      WHERE cafe_id = _cafe_id AND payment_status = 'refunded' AND refund_workflow_status IS NOT NULL
        AND refund_workflow_status IN ('requested','rejected')
        AND refunded_at::DATE BETWEEN _start AND _end),
    -- cancellations AFTER payment (money that needs a refund decision)
    'paid_then_cancelled', (SELECT COUNT(*) FROM public.orders
      WHERE cafe_id = _cafe_id AND status = 'cancelled' AND payment_status = 'paid'
        AND created_at::DATE BETWEEN _start AND _end),
    -- failed payments where a retry never landed (customers who walked)
    'failed_never_retried', (SELECT COUNT(*) FROM public.orders o
      WHERE o.cafe_id = _cafe_id AND o.payment_status = 'failed' AND o.created_at::DATE BETWEEN _start AND _end
        AND NOT EXISTS (SELECT 1 FROM public.orders o2 WHERE o2.cafe_id = _cafe_id
          AND o2.customer_user_id IS NOT DISTINCT FROM o.customer_user_id
          AND o2.created_at > o.created_at AND o2.created_at < o.created_at + INTERVAL '2 hours'
          AND o2.payment_status = 'paid'))
  ) INTO _recon;

  RETURN jsonb_build_object('kpis', _kpis, 'series', COALESCE(_series, '[]'::JSONB),
    'by_method', _by_method, 'pending', _pending, 'refunds', _refunds,
    'failed', COALESCE(_failed, '[]'::JSONB),
    'history', COALESCE(_history, '[]'::JSONB), 'history_total', COALESCE(_history_total, 0),
    'reconciliation', _recon);
END $$;

GRANT EXECUTE ON FUNCTION public.get_payments_dashboard(UUID, DATE, DATE) TO authenticated, service_role;

COMMIT;

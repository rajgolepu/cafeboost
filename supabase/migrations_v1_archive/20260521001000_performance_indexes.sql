-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260521001000_performance_indexes.sql
-- Purpose: Add missing indexes for analytics queries and webhook lookups
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- orders(created_at) — used by get_owner_analytics and get_payments_dashboard
-- for date range queries like created_at::DATE BETWEEN _start AND _end
CREATE INDEX IF NOT EXISTS idx_orders_created_at
  ON public.orders (created_at);

-- orders(payment_status) — used by almost every analytics function and
-- the Payments dashboard for filtering by payment status
CREATE INDEX IF NOT EXISTS idx_orders_payment_status
  ON public.orders (payment_status);

-- orders(razorpay_payment_id) — used by razorpay-webhook edge function
-- to look up orders by Razorpay payment ID for refund processing
CREATE INDEX IF NOT EXISTS idx_orders_razorpay_payment_id
  ON public.orders (razorpay_payment_id)
  WHERE razorpay_payment_id IS NOT NULL;

-- orders(cafe_id, status) — composite index for the most common query
-- pattern: "get all orders for cafe X with status Y"
CREATE INDEX IF NOT EXISTS idx_orders_cafe_status
  ON public.orders (cafe_id, status);

COMMENT ON INDEX public.idx_orders_created_at IS 'Supports date range analytics queries on orders';
COMMENT ON INDEX public.idx_orders_payment_status IS 'Supports payment status filtering in analytics and dashboards';
COMMENT ON INDEX public.idx_orders_razorpay_payment_id IS 'Supports webhook lookups by Razorpay payment ID (partial index, non-null only)';
COMMENT ON INDEX public.idx_orders_cafe_status IS 'Supports the most common query pattern: orders by cafe and status';

COMMIT;

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260907140000_orders_cafe_created_index.sql
--
-- Performance (2026-09-07 review): every analytics/RPC/reporting path
-- (get_owner_analytics v2, get_payments_dashboard v2, wait-time stats,
-- ops board, the */30 matview refresh) scans orders by cafe_id over a
-- created_at range. The existing single-column indexes (idx_orders_cafe_id,
-- idx_orders_created_at) force a cafe-wide scan for every range subquery —
-- ~15 separate scans per owner-dashboard load today, fine at demo scale
-- (~300 rows) but O(cafe orders × subqueries) as real order volume grows.
--
-- The composite (cafe_id, created_at DESC) is the standard multi-tenant
-- pattern: the cafe prefix narrows to the tenant and the time arm supports
-- range scans and recent-first LIMITs (KDS "active orders" etc.).
--
-- NOTE (documented for future tuning): several analytics SQL legs cast
-- created_at::date, which is NOT sargable — the index still applies via its
-- cafe_id prefix, but a follow-up that rewrites the casts to half-open
-- timestamptz ranges (created_at >= _start AND created_at < _end + 1 day)
-- would let the time arm participate. Deferred: current RPC latency is
-- ~40ms at pilot scale; rewriting 15+ cast sites is risk without payoff
-- until a cafe passes ~10k orders/30d.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

CREATE INDEX IF NOT EXISTS idx_orders_cafe_created
  ON public.orders (cafe_id, created_at DESC);

COMMIT;

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260905010000_ops_compliance.sql
--
-- Operational + India-compliance fixes from the 2026-09 full-product audit:
--  1. GST invoice numbering: financial-year series (INV/26-27/000001) per
--     cafe (audit P2.12). Indian tax practice expects a series that resets
--     each FY (Apr 1 – Mar 31). Legacy INV-000001 numbers are untouched;
--     the sequence key becomes (cafe_id, fy) so current-FY numbering
--     continues monotonically instead of restarting mid-year.
--  2. Trial-expiry sweep cron: flip trialing subscriptions with a past
--     trial_ends_at to past_due (audit P1.3) — the status column used to
--     lag behind the can_accept_orders gate.
--  3. Dunning notification: notify the owner exactly once when a
--     subscription goes past_due, so a failed B2B payment is never silent.
--  4. get_public_platform_stats: serve anon callers from a materialized-view
--     snapshot refreshed every 10 minutes instead of live table counts
--     (audit P2.5 — competitors could probe platform growth per request).
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────
-- 1. FY-based invoice series
-- ─────────────────────────────────────────────────────────
ALTER TABLE public.cafe_invoice_sequences
  ADD COLUMN IF NOT EXISTS fy TEXT;

-- Indian FY label: Apr 2026 – Mar 2027 => '26-27'. Shifting the date back
-- three months makes January–March fall into the previous FY's bucket.
UPDATE public.cafe_invoice_sequences
SET fy = to_char(now() - INTERVAL '3 months', 'YY') || '-' || to_char(now() - INTERVAL '3 months' + INTERVAL '1 year', 'YY')
WHERE fy IS NULL;

ALTER TABLE public.cafe_invoice_sequences ALTER COLUMN fy SET NOT NULL;

ALTER TABLE public.cafe_invoice_sequences DROP CONSTRAINT cafe_invoice_sequences_pkey;
ALTER TABLE public.cafe_invoice_sequences ADD CONSTRAINT cafe_invoice_sequences_pkey PRIMARY KEY (cafe_id, fy);

CREATE OR REPLACE FUNCTION public.generate_invoice_number()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _seq BIGINT;
  _fy TEXT := to_char(NEW.created_at - INTERVAL '3 months', 'YY')
           || '-' || to_char(NEW.created_at - INTERVAL '3 months' + INTERVAL '1 year', 'YY');
BEGIN
  -- Atomic upsert per (cafe, financial year); concurrent inserts serialise
  -- on the composite primary key. Each new FY restarts the sequence at 1.
  INSERT INTO public.cafe_invoice_sequences (cafe_id, fy, last_seq)
  VALUES (NEW.cafe_id, _fy, 1)
  ON CONFLICT (cafe_id, fy)
  DO UPDATE SET last_seq = public.cafe_invoice_sequences.last_seq + 1
  RETURNING last_seq INTO _seq;

  NEW.invoice_number := 'INV/' || _fy || '/' || LPAD(_seq::TEXT, 6, '0');
  RETURN NEW;
END $$;

COMMENT ON FUNCTION public.generate_invoice_number() IS
  'Purpose: Generates a sequential FY-series invoice number per cafe (INV/26-27/000001).
   Security: DEFINER. Caller: BEFORE INSERT trigger on orders. Concurrency: ON CONFLICT upsert
   on the (cafe_id, fy) primary key. Side effects: Upserts cafe_invoice_sequences, sets
   NEW.invoice_number.';

-- ─────────────────────────────────────────────────────────
-- 2 + 3. Trial expiry sweep + dunning notification
-- ─────────────────────────────────────────────────────────
-- Dunning notifications use a dedicated 'billing' kind so owners can filter
-- them; extend the enum first (PG17 allows ADD VALUE inside a transaction;
-- the value is only used at cron runtime, after commit).
ALTER TYPE public.notification_kind ADD VALUE IF NOT EXISTS 'billing';

CREATE OR REPLACE FUNCTION public.sweep_subscription_lifecycle()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _count INTEGER;
BEGIN
  -- Expired trials -> past_due. The functional gate (can_accept_orders)
  -- already checked trial_ends_at directly; this keeps the status column
  -- truthful for the UI and for owner communication.
  WITH expired AS (
    UPDATE public.cafe_subscriptions
    SET status = 'past_due', past_due_since = COALESCE(past_due_since, now()), updated_at = now()
    WHERE status = 'trialing' AND trial_ends_at IS NOT NULL AND trial_ends_at < now()
    RETURNING cafe_id, past_due_since
  )
  SELECT COUNT(*) INTO _count FROM expired;

  -- Dunning: notify owners whose subscription just entered past_due within
  -- the last hour (the sweep is hourly, so this fires exactly once).
  INSERT INTO public.notifications (cafe_id, owner_user_id, kind, title, body)
  SELECT s.cafe_id, c.owner_user_id, 'billing', 'Payment failed — action needed',
    'Your CafeBoost subscription payment failed and orders are paused. Update your payment method from Billing to resume.'
  FROM public.cafe_subscriptions s
  JOIN public.cafes c ON c.id = s.cafe_id
  WHERE s.status = 'past_due'
    AND s.past_due_since > now() - INTERVAL '1 hour'
    AND NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.cafe_id = s.cafe_id AND n.kind = 'billing'
        AND n.created_at > s.past_due_since - INTERVAL '1 hour'
    );

  RETURN _count;
END $$;

SELECT cron.schedule(
  'sweep-subscription-lifecycle',
  '0 * * * *',
  'SELECT public.sweep_subscription_lifecycle()'
);

-- ─────────────────────────────────────────────────────────
-- 4. Cached public platform stats (snapshot, not live probe)
-- ─────────────────────────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS public.platform_stats_cache AS
  SELECT
    (SELECT COUNT(*) FROM public.cafes
      WHERE onboarding_completed = true AND accept_online_orders = true) AS "liveCafes",
    (SELECT COUNT(*) FROM public.orders) AS "totalOrders",
    (SELECT COUNT(*) FROM public.orders WHERE status = 'completed') AS "completedOrders",
    (SELECT COUNT(*) FROM public.profiles) AS "totalUsers",
    (SELECT COUNT(DISTINCT city) FROM public.cafes WHERE city IS NOT NULL) AS "distinctCities",
    (SELECT COUNT(*) FROM public.menu_items WHERE available = true) AS "menuItems";

-- Single-row materialized view: a unique index on a column makes
-- REFRESH ... CONCURRENTLY possible.
CREATE UNIQUE INDEX IF NOT EXISTS platform_stats_cache_row_idx
  ON public.platform_stats_cache ("liveCafes");

SELECT cron.schedule(
  'refresh-platform-stats',
  '*/10 * * * *',
  'REFRESH MATERIALIZED VIEW CONCURRENTLY public.platform_stats_cache'
);

-- Same signature and keys as before; anon now reads the snapshot.
CREATE OR REPLACE FUNCTION public.get_public_platform_stats()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _r RECORD;
BEGIN
  SELECT * INTO _r FROM public.platform_stats_cache LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('liveCafes', 0, 'totalOrders', 0, 'completedOrders', 0,
      'totalUsers', 0, 'distinctCities', 0, 'menuItems', 0);
  END IF;
  RETURN jsonb_build_object(
    'liveCafes', _r."liveCafes",
    'totalOrders', _r."totalOrders",
    'completedOrders', _r."completedOrders",
    'totalUsers', _r."totalUsers",
    'distinctCities', _r."distinctCities",
    'menuItems', _r."menuItems"
  );
END $$;

REVOKE EXECUTE ON FUNCTION public.sweep_subscription_lifecycle() FROM PUBLIC, anon, authenticated;

COMMIT;

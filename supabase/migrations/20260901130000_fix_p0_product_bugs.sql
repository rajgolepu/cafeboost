-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260901130000_fix_p0_product_bugs.sql
--
-- Fixes the four P0 bugs found in the 2026-09-01 live end-to-end review
-- (docs/LAUNCH_READINESS.md B1–B4):
--
-- B1: New cafes got ZERO tables — 20260616072943 only backfilled cafes
--     existing at migration time, so the booking page was dead ("0 of 0
--     tables free") for every cafe created after 2026-06-16. Adds an
--     AFTER INSERT trigger + an idempotent backfill for existing cafes.
--
-- B3: Admin metrics divided INR totals by 100 ("paise" assumption from
--     the pilot-era fix). orders.total_amount is and always was INR
--     (numeric(10,2); every write path multiplies by 100 only when
--     talking to Razorpay). A ₹530 order displayed GMV ₹5.
--     NOTE FOR PROD: if any legacy pilot rows were actually written in
--     paise, rescale them FIRST with:
--       UPDATE orders SET total_amount = total_amount/100.0,
--         subtotal = subtotal/100.0, tax_amount = tax_amount/100.0
--       WHERE total_amount > 100000;  -- sanity-check this list before running
--
-- B4: customer_visits was never written — place_order_and_update_loyalty
--     stored login_session_id on the order but nothing inserted a visit,
--     so "1 visit per session" analytics were silently dead. Now the RPC
--     records the visit (ON CONFLICT DO NOTHING keeps it 1-per-session).
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────
-- B1a: Seed 4 default tables whenever a new cafe is created
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.seed_default_tables_for_cafe()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.tables (cafe_id, table_number, table_name, capacity, status, location_description, notes)
  SELECT
    NEW.id,
    seed.tnum,
    seed.tname,
    seed.cap,
    'available',
    seed.loc,
    NULL
  FROM (VALUES
    ('T1', 'Window seat',  2, 'Near the front window'),
    ('T2', 'Cozy corner',  2, 'Quiet corner booth'),
    ('T3', 'Center table', 4, 'Open seating in the middle'),
    ('T4', 'Group table',  6, 'Larger table for groups')
  ) AS seed(tnum, tname, cap, loc)
  WHERE NOT EXISTS (SELECT 1 FROM public.tables t WHERE t.cafe_id = NEW.id);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_seed_default_tables ON public.cafes;
CREATE TRIGGER trg_seed_default_tables
AFTER INSERT ON public.cafes
FOR EACH ROW
EXECUTE FUNCTION public.seed_default_tables_for_cafe();

COMMENT ON FUNCTION public.seed_default_tables_for_cafe() IS
  'B1 fix: every new cafe starts with 4 default tables so table booking works out of the box. Owner can rename/delete them in Tables.';

-- B1b: Backfill any existing cafes that still have zero tables (idempotent)
INSERT INTO public.tables (cafe_id, table_number, table_name, capacity, status, location_description, notes)
SELECT
  c.id, seed.tnum, seed.tname, seed.cap, 'available', seed.loc, NULL
FROM public.cafes c
CROSS JOIN (VALUES
  ('T1', 'Window seat',  2, 'Near the front window'),
  ('T2', 'Cozy corner',  2, 'Quiet corner booth'),
  ('T3', 'Center table', 4, 'Open seating in the middle'),
  ('T4', 'Group table',  6, 'Larger table for groups')
) AS seed(tnum, tname, cap, loc)
WHERE NOT EXISTS (SELECT 1 FROM public.tables t WHERE t.cafe_id = c.id)
ON CONFLICT (cafe_id, table_number) DO NOTHING;

-- ─────────────────────────────────────────────────────────────────────
-- B3a: get_platform_metrics — total_amount is INR; DO NOT divide by 100
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_platform_metrics()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _result JSONB;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'super_admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT jsonb_build_object(
    'total_cafes',       (SELECT COUNT(*) FROM public.cafes),
    'onboarded_cafes',   (SELECT COUNT(*) FROM public.cafes WHERE onboarding_completed = true),
    'trialing',          (SELECT COUNT(*) FROM public.cafe_subscriptions WHERE status = 'trialing'),
    'active',            (SELECT COUNT(*) FROM public.cafe_subscriptions WHERE status = 'active'),
    'past_due',          (SELECT COUNT(*) FROM public.cafe_subscriptions WHERE status = 'past_due'),
    'cancelled',         (SELECT COUNT(*) FROM public.cafe_subscriptions WHERE status = 'cancelled'),
    'paused',            (SELECT COUNT(*) FROM public.cafe_subscriptions WHERE status = 'paused'),
    -- MRR: include both 'active' AND 'trialing' so trial-period cafes show pipeline value.
    'mrr_inr',           COALESCE((
      SELECT SUM(p.price_monthly_inr)
      FROM public.cafe_subscriptions s JOIN public.subscription_plans p ON p.id = s.plan_id
      WHERE s.status IN ('active', 'trialing')
    ), 0),
    'signups_30d',       (SELECT COUNT(*) FROM public.cafes WHERE created_at > now() - INTERVAL '30 days'),
    -- orders_30d counts only paid orders (matches the GMV filter)
    'orders_30d',        (SELECT COUNT(*) FROM public.orders
                          WHERE created_at > now() - INTERVAL '30 days' AND payment_status = 'paid'),
    -- B3 FIX: total_amount is INR (numeric(10,2)). Do not rescale to paise —
    -- a ₹530 order was displaying as ₹5 of GMV.
    'gmv_30d_inr',       COALESCE((
      SELECT SUM(total_amount)
      FROM public.orders
      WHERE created_at > now() - INTERVAL '30 days' AND payment_status = 'paid'
    ), 0)
  ) INTO _result;
  RETURN _result;
END $$;

GRANT EXECUTE ON FUNCTION public.get_platform_metrics() TO authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- B3b: list_cafes_for_admin — same paise bug in total_revenue_inr
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.list_cafes_for_admin(_search text DEFAULT NULL::text, _status_filter text DEFAULT NULL::text, _limit integer DEFAULT 100, _offset integer DEFAULT 0)
RETURNS TABLE(cafe_id uuid, cafe_name text, cafe_slug text, city text, owner_email text, owner_name text, subscription_status subscription_status, plan_code text, trial_ends_at timestamp with time zone, current_period_end timestamp with time zone, cafe_created_at timestamp with time zone, total_orders bigint, total_revenue_inr numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'super_admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN QUERY
  SELECT
    c.id,
    c.name,
    c.slug,
    c.city,
    pr.email,
    pr.full_name,
    s.status,
    pl.code,
    s.trial_ends_at,
    s.current_period_end,
    c.created_at,
    COALESCE(oc.cnt, 0)::BIGINT,
    -- total_amount is INR; do not rescale to paise (B3 fix)
    COALESCE(oc.rev, 0)
  FROM public.cafes c
  LEFT JOIN public.cafe_subscriptions s ON s.cafe_id = c.id
  LEFT JOIN public.subscription_plans pl ON pl.id = s.plan_id
  LEFT JOIN public.profiles pr ON pr.user_id = c.owner_user_id
  LEFT JOIN LATERAL (
    SELECT COUNT(*) AS cnt, COALESCE(SUM(o.total_amount), 0) AS rev
    FROM public.orders o
    -- qualify: o.cafe_id avoids "ambiguous column" because both orders
    -- and cafe_subscriptions (joined as `s`) have a cafe_id column.
    WHERE o.cafe_id = c.id AND o.payment_status = 'paid'
  ) oc ON true
  WHERE
    (_search IS NULL OR c.name ILIKE '%' || _search || '%' OR c.slug ILIKE '%' || _search || '%' OR pr.email ILIKE '%' || _search || '%')
    AND (_status_filter IS NULL OR s.status::TEXT = _status_filter)
  ORDER BY c.created_at DESC
  LIMIT _limit OFFSET _offset;
END $$;

GRANT EXECUTE ON FUNCTION public.list_cafes_for_admin(text, text, integer, integer) TO authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- B4: record a customer visit inside the order RPC (1 per session)
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.place_order_and_update_loyalty(
  _cafe_id UUID, _customer_user_id UUID, _customer_name TEXT, _customer_phone TEXT,
  _notes TEXT, _source TEXT, _table_no TEXT, _items JSONB, _login_session_id TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _order_id UUID; _subtotal NUMERIC := 0; _tax_rate NUMERIC := 0;
  _tax_amount NUMERIC := 0; _total NUMERIC := 0; _accept_online BOOLEAN;
  _ppc NUMERIC := 0; _earned INTEGER := 0; _line JSONB; _item RECORD; _qty INTEGER;
  _src public.order_source;
BEGIN
  _src := COALESCE(_source::public.order_source, 'app'::public.order_source);

  PERFORM public.check_order_rate_limit(_customer_user_id, _cafe_id);

  IF (select auth.uid()) IS NULL OR (select auth.uid()) != _customer_user_id THEN
    RAISE EXCEPTION 'Not authorised' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF JSONB_ARRAY_LENGTH(_items) = 0 THEN RAISE EXCEPTION 'Cart is empty'; END IF;
  SELECT tax_rate, accept_online_orders, points_per_currency
  INTO _tax_rate, _accept_online, _ppc FROM public.cafes WHERE id = _cafe_id;
  IF _tax_rate IS NULL THEN RAISE EXCEPTION 'Cafe not found'; END IF;
  IF _accept_online = false AND _src != 'table' THEN RAISE EXCEPTION 'Not accepting online orders'; END IF;
  CREATE TEMP TABLE _resolved_items (menu_item_id UUID, name TEXT, price NUMERIC, quantity INTEGER) ON COMMIT DROP;
  FOR _line IN SELECT * FROM JSONB_ARRAY_ELEMENTS(_items) LOOP
    _qty := COALESCE((_line->>'quantity')::INT, 0);
    IF _qty < 1 OR _qty > 99 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
    SELECT id, name, price, available, cafe_id INTO _item FROM public.menu_items WHERE id = (_line->>'menu_item_id')::UUID;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item not on menu'; END IF;
    IF _item.cafe_id != _cafe_id THEN RAISE EXCEPTION 'Item belongs to different cafe'; END IF;
    IF _item.available = false THEN RAISE EXCEPTION '"%" unavailable', _item.name; END IF;
    INSERT INTO _resolved_items VALUES (_item.id, _item.name, _item.price, _qty);
    _subtotal := _subtotal + (_item.price * _qty);
  END LOOP;
  _tax_amount := ROUND((_subtotal * (_tax_rate / 100.0))::NUMERIC, 2);
  _total := _subtotal + _tax_amount;
  _earned := FLOOR(_subtotal * COALESCE(_ppc, 0))::INT;
  INSERT INTO public.orders (cafe_id, customer_user_id, customer_name, customer_phone, notes, source, table_no,
    subtotal, tax_amount, total_amount, earned_points, status, payment_status, login_session_id)
  VALUES (_cafe_id, _customer_user_id, _customer_name, _customer_phone, _notes, _src, _table_no,
    _subtotal, _tax_amount, _total, _earned, 'placed', 'pending', _login_session_id)
  RETURNING id INTO _order_id;
  INSERT INTO public.order_items (order_id, menu_item_id, name, price, quantity)
  SELECT _order_id, menu_item_id, name, price, quantity FROM _resolved_items;
  -- B4 fix: record the visit for this session (was never written anywhere).
  -- UNIQUE(customer_id, cafe_id, login_session_id) + ON CONFLICT keeps it
  -- one row per visit; guest/staff-placed orders (no session id) skip.
  IF _login_session_id IS NOT NULL THEN
    INSERT INTO public.customer_visits (customer_id, cafe_id, login_session_id)
    VALUES (_customer_user_id, _cafe_id, _login_session_id)
    ON CONFLICT (customer_id, cafe_id, login_session_id) DO NOTHING;
  END IF;
  RETURN JSONB_BUILD_OBJECT('id', _order_id, 'subtotal', _subtotal, 'tax_amount', _tax_amount,
    'total_amount', _total, 'earned_points', _earned);
END $$;

COMMENT ON FUNCTION public.place_order_and_update_loyalty(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT) IS 'Purpose: Places an order, calculates loyalty points, and records the cafe visit for the session (B4 fix). Security: DEFINER. Caller: RPC from client. Auth checks: Validates customer_user_id matches auth.uid(). Side effects: Creates order + order_items, one customer_visit per (customer, cafe, session), checks rate limits.';

COMMIT;

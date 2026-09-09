-- ═══════════════════════════════════════════════════════════════════════
-- Demo analytics seed — Brew & Bite (local dev only, NEVER for prod)
--
-- Generates ~30 days of realistic history for the owner analytics and
-- payments dashboards: peak-hour clustering, weekend lift, table QR vs
-- app vs walk-in sources, failed payments, cancellations, refunds,
-- repeat customers, churned regulars, and bookings. Historical orders
-- are inserted with explicit timestamps in the past.
--
-- v2 port (2026-09-09): resolves the cafe by SLUG (the old hardcoded
-- UUID died with every `supabase db reset`) and bootstraps its own demo
-- personas (Test Customer, churned Raj, staff Asha/Vikram) via the
-- gotrue-heap pattern, so it is self-contained on a fresh reset.
--
-- Run AFTER `npm run supabase:reset`:
--   docker exec -i supabase_db_<id> psql -U postgres -d postgres \
--     < scripts/seed-demo-analytics.sql
--
-- Idempotent-ish: wipes previous demo analytics rows for this cafe
-- (orders, order_items, bookings, shifts) before re-seeding.
-- Reset with `npm run supabase:reset` to get back to the pristine demo.
-- ═══════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on

BEGIN;

-- ── cafe by slug ─────────────────────────────────────────────────────
DO $$
DECLARE
  c UUID;
BEGIN
  SELECT id INTO c FROM public.cafes WHERE slug = 'brew-and-bite';
  IF c IS NULL THEN
    RAISE EXCEPTION 'Demo cafe brew-and-bite not found — run npm run supabase:reset first';
  END IF;
  DELETE FROM public.order_items WHERE order_id IN (SELECT id FROM public.orders WHERE cafe_id = c);
  DELETE FROM public.orders WHERE cafe_id = c;
  DELETE FROM public.bookings WHERE cafe_id = c;
  DELETE FROM public.table_sessions WHERE cafe_id = c;
END $$;

-- ── demo personas (gotrue heap; profiles via the handle_new_user trigger) ──
-- Test Customer + Raj (churned regular) + staff Asha & Vikram.
DO $$
BEGIN
  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, aud, role,
    instance_id, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, reauthentication_token, created_at, updated_at)
  VALUES
    ('8dde7438-4fe1-4e11-ba9b-d39e866ad353', 'test@cafeboost.test',
     '$2b$10$kMGBZEoXY8Rhcz3yySZL4OvcCG5MbGSm5EkKx9vwX860iSaz/iys2', now(),
     'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'::uuid,
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"full_name":"Test Customer","phone":"+919876543210"}'::jsonb,
     '', '', '', '', '', '', now(), now()),
    ('db3501b9-e0a9-4e2a-8c6f-a3d677af82b5', 'raj@cafeboost.test',
     '$2b$10$kMGBZEoXY8Rhcz3yySZL4OvcCG5MbGSm5EkKx9vwX860iSaz/iys2', now(),
     'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'::uuid,
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"full_name":"Raj Kulkarni"}'::jsonb,
     '', '', '', '', '', '', now(), now()),
    ('22222222-2222-4222-8222-2222222222b2', 'asha@cafeboost.test',
     '$2b$10$kMGBZEoXY8Rhcz3yySZL4OvcCG5MbGSm5EkKx9vwX860iSaz/iys2', now(),
     'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'::uuid,
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"full_name":"Asha Patil"}'::jsonb,
     '', '', '', '', '', '', now(), now()),
    ('33333333-3333-4333-8333-3333333333b3', 'vikram@cafeboost.test',
     '$2b$10$kMGBZEoXY8Rhcz3yySZL4OvcCG5MbGSm5EkKx9vwX860iSaz/iys2', now(),
     'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'::uuid,
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"full_name":"Vikram Shah"}'::jsonb,
     '', '', '', '', '', '', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  SELECT u.id, u.id, u.email,
         jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
         'email', now(), now(), now()
  FROM auth.users u
  WHERE u.id IN ('8dde7438-4fe1-4e11-ba9b-d39e866ad353',
                 'db3501b9-e0a9-4e2a-8c6f-a3d677af82b5',
                 '22222222-2222-4222-8222-2222222222b2',
                 '33333333-3333-4333-8333-3333333333b3')
  ON CONFLICT DO NOTHING;
END $$;

-- ── staff rows so the staff-performance table has real names ──────────
WITH c AS (SELECT id FROM public.cafes WHERE slug = 'brew-and-bite')
INSERT INTO public.cafe_staff (cafe_id, user_id, role, status, joined_at, full_name, email)
SELECT c.id, v.uid, v.role::public.app_role, 'active', now() - (v.days || ' days')::interval, v.nm, v.em
FROM c, (VALUES
  ('22222222-2222-4222-8222-2222222222b2'::uuid, 'chef',   90, 'Asha (Kitchen)',  'asha@cafeboost.test'),
  ('33333333-3333-4333-8333-3333333333b3'::uuid, 'runner', 60, 'Vikram (Runner)', 'vikram@cafeboost.test')
) AS v(uid, role, days, nm, em)
ON CONFLICT (cafe_id, user_id) DO NOTHING;

-- ── a few historical shifts so hours_worked isn't always zero ──────────
-- (per-user NOT EXISTS: a live shift from today's manual testing must not
-- suppress the demo history rows)
WITH c AS (SELECT id FROM public.cafes WHERE slug = 'brew-and-bite')
INSERT INTO public.staff_shifts (cafe_id, user_id, clock_in_at, clock_out_at, total_break_seconds)
SELECT c.id, v.uid, v.ci, v.co, 0
FROM c, (VALUES
  ('22222222-2222-4222-8222-2222222222b2'::uuid, now() - interval '2 days' + interval '9 hours', now() - interval '2 days' + interval '17 hours'),
  ('22222222-2222-4222-8222-2222222222b2'::uuid, now() - interval '5 days' + interval '9 hours', now() - interval '5 days' + interval '16 hours'),
  ('33333333-3333-4333-8333-3333333333b3'::uuid, now() - interval '3 days' + interval '10 hours', now() - interval '3 days' + interval '18 hours')
) AS v(uid, ci, co)
WHERE NOT EXISTS (
  SELECT 1 FROM public.staff_shifts s
  WHERE s.cafe_id = c.id AND s.user_id = v.uid AND s.clock_in_at < now() - interval '1 day'
);

-- ── 30 days of live-ish history ───────────────────────────────────────
DO $$
DECLARE
  c UUID := (SELECT id FROM public.cafes WHERE slug = 'brew-and-bite');
  owner_id UUID := '00000000-0000-4000-8000-0000000000c0';
  test_cust UUID := '8dde7438-4fe1-4e11-ba9b-d39e866ad353';
  raj UUID := 'db3501b9-e0a9-4e2a-8c6f-a3d677af82b5';
  staff_b UUID := '22222222-2222-4222-8222-2222222222b2';
  -- menu: (id, price)
  menu RECORD;
  m_capp UUID; m_latte UUID; m_coldbrew UUID; m_sandwich UUID; m_croissant UUID; m_cake UUID; m_banana UUID;
  d INT; ts TIMESTAMPTZ; hour INT; dow INT;
  n_orders INT; o INT; ord_id UUID; n_items INT; itm UUID; qty INT;
  sub NUMERIC; tax NUMERIC; tot NUMERIC;
  pay_status TEXT; ord_status TEXT; method TEXT; src TEXT; tbl TEXT;
  cust UUID; cust_name TEXT;
  tables_arr TEXT[] := ARRAY['T1','T2','T3','T4'];
  methods_arr TEXT[] := ARRAY['razorpay','upi','card','cash'];
  rnd DOUBLE PRECISION;
BEGIN
  SELECT id INTO m_capp FROM public.menu_items WHERE cafe_id = c AND name = 'Cappuccino';
  SELECT id INTO m_latte FROM public.menu_items WHERE cafe_id = c AND name = 'Iced Latte';
  SELECT id INTO m_coldbrew FROM public.menu_items WHERE cafe_id = c AND name = 'Cold Brew';
  SELECT id INTO m_sandwich FROM public.menu_items WHERE cafe_id = c AND name = 'Grilled Sandwich';
  SELECT id INTO m_croissant FROM public.menu_items WHERE cafe_id = c AND name = 'Almond Croissant';
  SELECT id INTO m_cake FROM public.menu_items WHERE cafe_id = c AND name = 'Dark Chocolate Cake';
  SELECT id INTO m_banana FROM public.menu_items WHERE cafe_id = c AND name = 'Banana Bread';

  -- churned regular: Raj ordered 2+ times in the 2 months BEFORE the
  -- last-30-days window, never during it (drives the churn insight)
  FOR d IN 32..35 LOOP
    INSERT INTO public.orders (cafe_id, customer_user_id, customer_name, status, payment_status, source, table_no,
        subtotal, tax_amount, total_amount, payment_method, created_at, accepted_at, ready_at, served_at, completed_at, assigned_staff_id)
    VALUES (c, raj, 'Raj', 'completed'::public.order_status, 'paid'::public.payment_status, 'walk_in'::public.order_source, tables_arr[1 + (d % 4)],
        420, 21, 441, 'cash', now() - (d || ' days')::interval,
        now() - (d || ' days')::interval + interval '2 minutes',
        now() - (d || ' days')::interval + interval '9 minutes',
        now() - (d || ' days')::interval + interval '11 minutes',
        now() - (d || ' days')::interval + interval '40 minutes', staff_b);
    INSERT INTO public.order_items (order_id, menu_item_id, name, quantity, price)
    SELECT o.id, m_capp, 'Cappuccino', 1, 180 FROM public.orders o WHERE o.customer_user_id = raj ORDER BY created_at DESC LIMIT 1;
    INSERT INTO public.order_items (order_id, menu_item_id, name, quantity, price)
    SELECT o.id, m_sandwich, 'Grilled Sandwich', 1, 260 FROM public.orders o WHERE o.customer_user_id = raj ORDER BY created_at DESC LIMIT 1;
  END LOOP;

  FOR d IN REVERSE 29..0 LOOP
    dow := EXTRACT(DOW FROM (CURRENT_DATE - d))::INT;
    -- 8-12 orders/day, weekends ~40% busier
    n_orders := 8 + (d % 3) + CASE WHEN dow IN (0, 6) THEN 3 ELSE 0 END;
    IF d <= 1 THEN n_orders := n_orders - 4; END IF;  -- last 2 days slightly quiet

    FOR o IN 1..n_orders LOOP
      -- peak hours: 8-10am coffee rush, 1-2pm lunch, 7-9pm evening
      rnd := random();
      hour := CASE
        WHEN rnd < 0.30 THEN 8 + floor(random() * 3)::INT      -- morning rush
        WHEN rnd < 0.55 THEN 12 + floor(random() * 3)::INT     -- lunch
        WHEN rnd < 0.85 THEN 19 + floor(random() * 2)::INT     -- evening
        ELSE 15 + floor(random() * 3)::INT                    -- afternoon lull
      END;
      ts := (CURRENT_DATE - d) + (hour || ' hours')::interval + (floor(random() * 55)::INT || ' minutes')::interval;

      -- customer: Test Customer is a regular (35%), staff occasionally, mostly guests
      rnd := random();
      IF rnd < 0.35 THEN cust := test_cust; cust_name := 'Test Customer';
      ELSIF rnd < 0.42 THEN cust := staff_b; cust_name := 'Walk-in (Asha)';
      ELSIF rnd < 0.50 THEN cust := owner_id; cust_name := 'Walk-in (Guest)';
      ELSE cust := NULL; cust_name := 'Walk-in Guest ' || floor(random() * 40)::INT;
      END IF;

      -- source: table QR 45%, app 30%, walk-in 25%
      rnd := random();
      IF rnd < 0.45 THEN src := 'table'; tbl := tables_arr[1 + floor(random() * 4)::INT];
      ELSIF rnd < 0.75 THEN src := 'qr'; tbl := tables_arr[1 + floor(random() * 4)::INT];
      ELSE src := 'walk_in'; tbl := NULL;
      END IF;

      -- payment outcome: 88% paid, 5% failed, 7% pending (recent only)
      rnd := random();
      IF rnd < 0.05 THEN pay_status := 'failed';
      ELSIF rnd < 0.12 AND d <= 2 THEN pay_status := 'pending';
      ELSE pay_status := 'paid';
      END IF;

      -- 4% cancelled (failed payments also become cancelled — the
      -- customer abandoned after the gateway declined)
      ord_status := 'completed';
      IF pay_status = 'failed' THEN ord_status := 'cancelled';
      ELSIF random() < 0.04 THEN ord_status := 'cancelled';
      END IF;

      n_items := 1 + floor(random() * 3)::INT;
      sub := 0;
      ord_id := gen_random_uuid();

      INSERT INTO public.orders (id, cafe_id, customer_user_id, customer_name, status, payment_status, source, table_no,
        subtotal, tax_amount, total_amount, payment_method, created_at, assigned_staff_id)
      VALUES (ord_id, c, cust, cust_name, ord_status::public.order_status, pay_status::public.payment_status, src::public.order_source, tbl, 0, 0, 0,
        COALESCE(methods_arr[1 + floor(random() * 4)::INT], 'razorpay'), ts,
        CASE WHEN cust = staff_b THEN staff_b ELSE NULL END);

      FOR i IN 1..n_items LOOP
        rnd := random();
        IF rnd < 0.25 THEN itm := m_capp; qty := 1 + floor(random() * 2)::INT;
        ELSIF rnd < 0.45 THEN itm := m_latte; qty := 1;
        ELSIF rnd < 0.60 THEN itm := m_coldbrew; qty := 1;
        ELSIF rnd < 0.75 THEN itm := m_sandwich; qty := 1 + floor(random() * 2)::INT;
        ELSIF rnd < 0.85 THEN itm := m_croissant; qty := 1;
        ELSIF rnd < 0.95 THEN itm := m_cake; qty := 1;
        ELSE itm := m_banana; qty := 1;
        END IF;
        SELECT name, price INTO menu FROM public.menu_items WHERE id = itm;
        INSERT INTO public.order_items (order_id, menu_item_id, name, quantity, price)
        VALUES (ord_id, itm, menu.name, qty, menu.price);
        sub := sub + qty * menu.price;
      END LOOP;

      tax := ROUND((sub * 0.05)::NUMERIC, 2);
      tot := sub + tax;
      UPDATE public.orders SET subtotal = sub, tax_amount = tax, total_amount = tot,
        accepted_at = ts + interval '2 minutes',
        ready_at = CASE WHEN ord_status = 'cancelled' THEN NULL ELSE ts + (4 + floor(random() * 12)::INT || ' minutes')::interval END,
        served_at = CASE WHEN ord_status IN ('completed','served') THEN ts + interval '25 minutes' ELSE NULL END,
        completed_at = CASE WHEN ord_status = 'completed' THEN ts + interval '45 minutes' ELSE NULL END,
        paid_at = CASE WHEN pay_status = 'paid' THEN ts + interval '3 minutes' ELSE NULL END
      WHERE id = ord_id;

      -- 3 refunds scattered through the period (paid then refunded)
      IF pay_status = 'paid' AND random() < 0.015 THEN
        UPDATE public.orders SET payment_status = 'refunded', refunded_amount = tot,
          refunded_at = ts + interval '1 day', refund_id = 'rf_seed_' || substr(ord_id::TEXT, 1, 8)
        WHERE id = ord_id;
      END IF;
    END LOOP;
  END LOOP;

  -- ── bookings: ~2/day, mostly confirmed, some checked-in ────────────
  FOR d IN REVERSE 29..0 LOOP
    FOR o IN 1..(1 + floor(random() * 2)::INT) LOOP
      INSERT INTO public.bookings (cafe_id, customer_user_id, customer_name, customer_phone, booking_date, booking_time,
        persons, status, table_no, checked_in_at, confirmed_at)
      VALUES (c,
        CASE WHEN random() < 0.4 THEN test_cust ELSE NULL END,
        'Booking Guest ' || floor(random() * 30)::INT,
        '+9198' || floor(random() * 90000000 + 10000000)::INT,
        CURRENT_DATE - d,
        (10 + floor(random() * 10)::INT) || ':00',
        2 + floor(random() * 4)::INT,
        (ARRAY['confirmed','confirmed','checked_in','completed','cancelled','no_show'])[1 + floor(random() * 6)::INT]::public.booking_status,
        tables_arr[1 + floor(random() * 4)::INT],
        NULL, NULL);
    END LOOP;
    -- make checked_in rows actually checked in
    UPDATE public.bookings SET checked_in_at = (booking_date::TIMESTAMPTZ + booking_time::TIME),
      confirmed_at = (booking_date::TIMESTAMPTZ + booking_time::TIME) - interval '2 hours'
    WHERE cafe_id = c AND booking_date = CURRENT_DATE - d AND status IN ('checked_in','completed');
    UPDATE public.bookings SET confirmed_at = (booking_date::TIMESTAMPTZ + booking_time::TIME) - interval '3 hours'
    WHERE cafe_id = c AND booking_date = CURRENT_DATE - d AND status = 'confirmed';
  END LOOP;
END $$;

-- refresh the materialized view the analytics KPIs read from
REFRESH MATERIALIZED VIEW public.mv_cafe_daily_stats;

-- ── restore live state ─────────────────────────────────────────────
-- The order triggers opened table sessions + marked tables occupied
-- for today's seeded orders (all terminal now, but sessions close on
-- ORDER UPDATE, which bulk INSERTs don't do). Close them + free tables
-- so the app's live tables/booking pages start clean.
UPDATE public.table_sessions SET state = 'closed', closed_at = now(), closed_reason = 'seed'
 WHERE state = 'open';
UPDATE public.tables SET status = 'available', current_order_id = NULL;

COMMIT;

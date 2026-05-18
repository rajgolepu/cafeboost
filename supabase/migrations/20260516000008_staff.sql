-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000007_staff
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_tables.sql
-- ─────────────────────────────────────────────
-- Migration for staff domain tables

CREATE TABLE IF NOT EXISTS public.staff_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  clock_in_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  clock_out_at TIMESTAMPTZ,
  total_break_seconds INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.staff_shifts ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.staff_breaks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id UUID NOT NULL REFERENCES public.staff_shifts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.staff_breaks ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.cash_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id),
  order_id UUID NOT NULL REFERENCES public.orders(id),
  staff_id UUID NOT NULL REFERENCES auth.users(id),
  amount DECIMAL(12,2) NOT NULL,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.cash_collections ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.cash_drawer_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  staff_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  transaction_type VARCHAR(20) NOT NULL
    CHECK (transaction_type IN ('open','close','cash_in','cash_out','sale','refund','adjustment')),
  amount NUMERIC(10,2) NOT NULL,
  previous_balance NUMERIC(10,2) NOT NULL DEFAULT 0,
  new_balance NUMERIC(10,2) NOT NULL DEFAULT 0,
  description TEXT,
  reference_order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  reference_booking_id UUID REFERENCES public.bookings(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);
ALTER TABLE public.cash_drawer_transactions ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.staff_performance_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  snapshot_date DATE NOT NULL,
  metrics JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(staff_id, cafe_id, snapshot_date)
);
ALTER TABLE public.staff_performance_snapshots ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_staff_shifts_cafe_user ON public.staff_shifts(cafe_id, user_id, clock_in_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_shifts_open ON public.staff_shifts(user_id) WHERE clock_out_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_staff_breaks_shift ON public.staff_breaks(shift_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_breaks_open ON public.staff_breaks(shift_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_cash_collections_cafe_id ON public.cash_collections(cafe_id);
CREATE INDEX IF NOT EXISTS idx_cash_collections_order_id ON public.cash_collections(order_id);
CREATE INDEX IF NOT EXISTS idx_cash_collections_staff_id ON public.cash_collections(staff_id);
CREATE INDEX IF NOT EXISTS idx_cash_drawer_cafe_id ON public.cash_drawer_transactions(cafe_id);
CREATE INDEX IF NOT EXISTS idx_cash_drawer_staff_user_id ON public.cash_drawer_transactions(staff_user_id) WHERE staff_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cash_drawer_reference_order_id ON public.cash_drawer_transactions(reference_order_id) WHERE reference_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cash_drawer_reference_booking_id ON public.cash_drawer_transactions(reference_booking_id) WHERE reference_booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cash_drawer_created_by ON public.cash_drawer_transactions(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cash_drawer_created_at ON public.cash_drawer_transactions(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_breaks_cafe_id ON public.staff_breaks(cafe_id);
CREATE INDEX IF NOT EXISTS idx_staff_breaks_user_id ON public.staff_breaks(user_id);
CREATE INDEX IF NOT EXISTS idx_staff_performance_snapshots_staff_cafe ON public.staff_performance_snapshots(staff_id, cafe_id);
CREATE INDEX IF NOT EXISTS idx_staff_performance_snapshots_date ON public.staff_performance_snapshots(snapshot_date);

-- ─────────────────────────────────────────────
-- Source: 02_functions.sql
-- ─────────────────────────────────────────────
-- Migration for staff domain functions

CREATE OR REPLACE FUNCTION public.clock_in()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _staff RECORD; _shift_id UUID;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _staff FROM public.cafe_staff WHERE user_id = _u AND status = 'active' LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No active staff assignment'; END IF;
  SELECT id INTO _shift_id FROM public.staff_shifts WHERE user_id = _u AND clock_out_at IS NULL LIMIT 1;
  IF _shift_id IS NOT NULL THEN RETURN jsonb_build_object('id', _shift_id, 'already_open', true); END IF;
  INSERT INTO public.staff_shifts (cafe_id, user_id) VALUES (_staff.cafe_id, _u) RETURNING id INTO _shift_id;
  RETURN jsonb_build_object('id', _shift_id, 'started', true);
END $$;

COMMENT ON FUNCTION public.clock_in IS 'Function to handle clock_in';

CREATE OR REPLACE FUNCTION public.clock_out(_notes TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _shift RECORD; _open_break RECORD; _extra INT := 0;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _shift FROM public.staff_shifts WHERE user_id = _u AND clock_out_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No open shift'; END IF;
  SELECT * INTO _open_break FROM public.staff_breaks WHERE shift_id = _shift.id AND ended_at IS NULL FOR UPDATE;
  IF FOUND THEN
    UPDATE public.staff_breaks SET ended_at = now() WHERE id = _open_break.id;
    _extra := EXTRACT(EPOCH FROM (now() - _open_break.started_at))::INT;
  END IF;
  UPDATE public.staff_shifts SET clock_out_at = now(), total_break_seconds = total_break_seconds + _extra,
    notes = COALESCE(_notes, notes) WHERE id = _shift.id;
  RETURN jsonb_build_object('id', _shift.id, 'closed', true);
END $$;

COMMENT ON FUNCTION public.clock_out IS 'Function to handle clock_out';

CREATE OR REPLACE FUNCTION public.start_break()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _shift RECORD; _bid UUID;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _shift FROM public.staff_shifts WHERE user_id = _u AND clock_out_at IS NULL LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Clock in first'; END IF;
  IF EXISTS (SELECT 1 FROM public.staff_breaks WHERE shift_id = _shift.id AND ended_at IS NULL) THEN
    RAISE EXCEPTION 'Break already in progress'; END IF;
  INSERT INTO public.staff_breaks (shift_id, user_id, cafe_id) VALUES (_shift.id, _u, _shift.cafe_id) RETURNING id INTO _bid;
  RETURN jsonb_build_object('id', _bid);
END $$;

COMMENT ON FUNCTION public.start_break IS 'Function to handle start_break';

CREATE OR REPLACE FUNCTION public.end_break()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _br RECORD; _secs INT;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT b.* INTO _br FROM public.staff_breaks b JOIN public.staff_shifts s ON s.id = b.shift_id
  WHERE b.user_id = _u AND b.ended_at IS NULL AND s.clock_out_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No active break'; END IF;
  _secs := EXTRACT(EPOCH FROM (now() - _br.started_at))::INT;
  UPDATE public.staff_breaks SET ended_at = now() WHERE id = _br.id;
  UPDATE public.staff_shifts SET total_break_seconds = total_break_seconds + _secs WHERE id = _br.shift_id;
  RETURN jsonb_build_object('id', _br.id, 'seconds', _secs);
END $$;

COMMENT ON FUNCTION public.end_break IS 'Function to handle end_break';

CREATE OR REPLACE FUNCTION public.set_staff_break(_on_break BOOLEAN)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid();
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  UPDATE public.cafe_staff SET on_break = _on_break, updated_at = now() WHERE user_id = _u AND status = 'active';
  IF _on_break THEN PERFORM public.start_break(); ELSE PERFORM public.end_break(); END IF;
END $$;

COMMENT ON FUNCTION public.set_staff_break IS 'Function to handle set_staff_break';

CREATE OR REPLACE FUNCTION public.get_my_staff_stats(_days INT DEFAULT 7)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _start TIMESTAMPTZ := now() - (_days || ' days')::INTERVAL; _out JSONB;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT jsonb_build_object(
    'orders_accepted', COALESCE((SELECT COUNT(*) FROM public.orders WHERE accepted_by = _u AND accepted_at >= _start), 0),
    'orders_prepared', COALESCE((SELECT COUNT(*) FROM public.orders WHERE prepared_by = _u AND ready_at >= _start), 0),
    'orders_served', COALESCE((SELECT COUNT(*) FROM public.orders WHERE served_by = _u AND served_at >= _start), 0),
    'orders_completed', COALESCE((SELECT COUNT(*) FROM public.orders WHERE completed_by = _u AND completed_at >= _start), 0),
    'revenue_touched', COALESCE((SELECT SUM(total_amount) FROM public.orders
      WHERE (accepted_by = _u OR prepared_by = _u OR served_by = _u OR completed_by = _u)
        AND payment_status = 'paid' AND created_at >= _start), 0),
    'avg_prep_seconds', COALESCE((SELECT AVG(EXTRACT(EPOCH FROM (ready_at - preparing_at)))
      FROM public.orders WHERE prepared_by = _u AND ready_at >= _start AND preparing_at IS NOT NULL), 0),
    'avg_serve_seconds', COALESCE((SELECT AVG(EXTRACT(EPOCH FROM (served_at - ready_at)))
      FROM public.orders WHERE served_by = _u AND served_at >= _start AND ready_at IS NOT NULL), 0),
    'hours_worked', COALESCE((SELECT SUM(EXTRACT(EPOCH FROM (COALESCE(clock_out_at, now()) - clock_in_at)) - total_break_seconds) / 3600.0
      FROM public.staff_shifts WHERE user_id = _u AND clock_in_at >= _start), 0),
    'open_shift', (SELECT jsonb_build_object('id', id, 'clock_in_at', clock_in_at) FROM public.staff_shifts WHERE user_id = _u AND clock_out_at IS NULL LIMIT 1),
    'open_break', (SELECT jsonb_build_object('id', b.id, 'started_at', b.started_at) FROM public.staff_breaks b
      JOIN public.staff_shifts s ON s.id = b.shift_id WHERE b.user_id = _u AND b.ended_at IS NULL AND s.clock_out_at IS NULL LIMIT 1)
  ) INTO _out;
  RETURN _out;
END $$;

COMMENT ON FUNCTION public.get_my_staff_stats IS 'Function to handle get_my_staff_stats';

CREATE OR REPLACE FUNCTION public.get_staff_performance(_cafe_id UUID, _days INT DEFAULT 7)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _start TIMESTAMPTZ := now() - (_days || ' days')::INTERVAL; _rows JSONB;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY (t.orders_accepted + t.orders_prepared + t.orders_served + t.orders_completed) DESC), '[]'::JSONB)
  INTO _rows FROM (
    SELECT cs.user_id, cs.role::TEXT AS role,
      COALESCE(NULLIF(cs.full_name, ''), p.full_name, p.email, 'Staff') AS name,
      COALESCE(cs.email, p.email) AS email, cs.status, cs.joined_at,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.accepted_by = cs.user_id AND o.accepted_at >= _start) AS orders_accepted,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.prepared_by = cs.user_id AND o.ready_at >= _start) AS orders_prepared,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.served_by = cs.user_id AND o.served_at >= _start) AS orders_served,
      (SELECT COUNT(*) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.completed_by = cs.user_id AND o.completed_at >= _start) AS orders_completed,
      COALESCE((SELECT SUM(total_amount) FROM public.orders o WHERE o.cafe_id = _cafe_id AND o.payment_status = 'paid'
        AND (o.accepted_by = cs.user_id OR o.prepared_by = cs.user_id OR o.served_by = cs.user_id OR o.completed_by = cs.user_id)
        AND o.created_at >= _start), 0) AS revenue_touched,
      COALESCE((SELECT AVG(EXTRACT(EPOCH FROM (ready_at - preparing_at))) FROM public.orders
        WHERE cafe_id = _cafe_id AND prepared_by = cs.user_id AND ready_at >= _start AND preparing_at IS NOT NULL), 0)::INT AS avg_prep_seconds,
      COALESCE((SELECT SUM(EXTRACT(EPOCH FROM (COALESCE(clock_out_at, now()) - clock_in_at)) - total_break_seconds) / 3600.0
        FROM public.staff_shifts WHERE cafe_id = _cafe_id AND user_id = cs.user_id AND clock_in_at >= _start), 0) AS hours_worked,
      EXISTS(SELECT 1 FROM public.staff_shifts WHERE cafe_id = _cafe_id AND user_id = cs.user_id AND clock_out_at IS NULL) AS on_shift
    FROM public.cafe_staff cs LEFT JOIN public.profiles p ON p.user_id = cs.user_id
    WHERE cs.cafe_id = _cafe_id AND cs.status = 'active'
  ) t;
  RETURN jsonb_build_object('staff', _rows, 'period_days', _days);
END $$;

COMMENT ON FUNCTION public.get_staff_performance IS 'Function to handle get_staff_performance';

CREATE OR REPLACE FUNCTION public.get_staff_shifts(_cafe_id UUID, _days INT DEFAULT 14)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _start TIMESTAMPTZ := now() - (_days || ' days')::INTERVAL; _rows JSONB;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.clock_in_at DESC), '[]'::JSONB) INTO _rows FROM (
    SELECT s.id, s.user_id, s.clock_in_at, s.clock_out_at, s.total_break_seconds,
      COALESCE(NULLIF(cs.full_name, ''), p.full_name, p.email, 'Staff') AS name, cs.role::TEXT AS role
    FROM public.staff_shifts s
    LEFT JOIN public.cafe_staff cs ON cs.user_id = s.user_id AND cs.cafe_id = s.cafe_id
    LEFT JOIN public.profiles p ON p.user_id = s.user_id
    WHERE s.cafe_id = _cafe_id AND s.clock_in_at >= _start
  ) t;
  RETURN _rows;
END $$;

COMMENT ON FUNCTION public.get_staff_shifts IS 'Function to handle get_staff_shifts';

CREATE OR REPLACE FUNCTION public.record_staff_performance_snapshot(_staff_id UUID, _cafe_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _metrics JSONB;
BEGIN
  IF (select auth.uid()) IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT jsonb_build_object(
    'orders_processed', COUNT(DISTINCT o.id),
    'average_preparation_time', ROUND(AVG(EXTRACT(EPOCH FROM (o.updated_at - o.created_at))), 2),
    'cancellation_rate', ROUND(COUNT(CASE WHEN o.status = 'cancelled' THEN 1 END) * 100.0 / NULLIF(COUNT(o.id), 0), 2),
    'total_revenue', COALESCE(SUM(o.total_amount), 0),
    'customer_satisfaction', COALESCE(AVG(f.rating), 0)
  ) INTO _metrics FROM public.orders o
  LEFT JOIN public.customer_feedback f ON f.order_id = o.id AND f.cafe_id = _cafe_id
  WHERE o.cafe_id = _cafe_id AND o.status IN ('completed', 'cancelled') AND o.created_at >= CURRENT_DATE;
  INSERT INTO public.staff_performance_snapshots (staff_id, cafe_id, snapshot_date, metrics)
  VALUES (_staff_id, _cafe_id, CURRENT_DATE, _metrics)
  ON CONFLICT (staff_id, cafe_id, snapshot_date) DO UPDATE SET metrics = EXCLUDED.metrics;
  RETURN _metrics;
END $$;

COMMENT ON FUNCTION public.record_staff_performance_snapshot IS 'Function to handle record_staff_performance_snapshot';

CREATE OR REPLACE FUNCTION public.get_staff_leaderboard(p_cafe_id UUID, p_period_days INTEGER DEFAULT 7)
RETURNS TABLE(staff_id UUID, staff_name TEXT, role TEXT, orders_processed INTEGER,
  average_preparation_time_seconds NUMERIC, customer_satisfaction_rating NUMERIC,
  rank BIGINT, efficiency_score INTEGER, revenue_contribution_pct NUMERIC, change_from_previous INTEGER, trend TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _start TIMESTAMPTZ := now() - (p_period_days || ' days')::INTERVAL; _yesterday DATE := (now() - INTERVAL '1 day')::DATE; _total_rev NUMERIC;
BEGIN
  IF (select auth.uid()) IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT SUM(total_amount) INTO _total_rev FROM public.orders
  WHERE cafe_id = p_cafe_id AND created_at >= _start AND status IN ('completed','ready','preparing','accepted');
  RETURN QUERY
  WITH cm AS (
    SELECT cs.user_id, p.full_name, p.role::TEXT,
      COUNT(o.id)::INTEGER AS o_proc,
      COALESCE(AVG(EXTRACT(EPOCH FROM (o.ready_at - o.accepted_at))), 0)::NUMERIC AS a_prep,
      COALESCE(AVG(f.rating), 0)::NUMERIC AS c_sat,
      SUM(o.total_amount)::NUMERIC AS s_rev
    FROM public.cafe_staff cs JOIN public.profiles p ON p.id = cs.user_id
    LEFT JOIN public.orders o ON o.paid_collected_by = cs.user_id AND o.cafe_id = p_cafe_id
      AND o.created_at >= _start AND o.status IN ('completed','ready','preparing','accepted')
    LEFT JOIN public.customer_feedback f ON f.order_id = o.id
    WHERE cs.cafe_id = p_cafe_id GROUP BY cs.user_id, p.full_name, p.role
  ), ys AS (
    SELECT s.staff_id, (s.metrics->>'orders_processed')::INTEGER AS prev FROM public.staff_performance_snapshots s
    WHERE s.cafe_id = p_cafe_id AND s.snapshot_date = _yesterday
  )
  SELECT m.user_id, m.full_name, m.role, m.o_proc, m.a_prep, m.c_sat,
    RANK() OVER (ORDER BY public.calculate_staff_efficiency_score(m.o_proc, m.a_prep, m.c_sat) DESC),
    public.calculate_staff_efficiency_score(m.o_proc, m.a_prep, m.c_sat),
    CASE WHEN COALESCE(_total_rev, 0) > 0 THEN ROUND((m.s_rev / _total_rev) * 100, 1) ELSE 0 END,
    COALESCE(m.o_proc - y.prev, 0),
    CASE WHEN (m.o_proc - y.prev) > 2 THEN 'up' WHEN (m.o_proc - y.prev) < -2 THEN 'down' ELSE 'stable' END
  FROM cm m LEFT JOIN ys y ON y.staff_id = m.user_id ORDER BY 8 DESC;
END $$;

COMMENT ON FUNCTION public.get_staff_leaderboard IS 'Function to handle get_staff_leaderboard';

CREATE OR REPLACE FUNCTION public.calculate_staff_efficiency_score(
  p_orders_processed INTEGER, p_avg_prep_time_seconds NUMERIC, p_customer_satisfaction NUMERIC)
RETURNS INTEGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = public IMMUTABLE AS $$
DECLARE v_o NUMERIC; v_p NUMERIC; v_s NUMERIC;
BEGIN
  v_o := LEAST(p_orders_processed / 100.0, 1.0) * 100.0;
  v_p := GREATEST(0, 100.0 - (p_avg_prep_time_seconds / 300.0) * 100.0);
  v_s := COALESCE(p_customer_satisfaction, 0) * 20.0;
  RETURN ROUND(v_o * 0.4 + v_p * 0.3 + v_s * 0.3);
END $$;

COMMENT ON FUNCTION public.calculate_staff_efficiency_score IS 'Function to handle calculate_staff_efficiency_score';

CREATE OR REPLACE FUNCTION public.open_cash_drawer(_cafe_id UUID, _opening_amount NUMERIC, _staff_user_id UUID DEFAULT NULL, _notes TEXT DEFAULT NULL)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _id UUID;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT (public.is_cafe_owner(_u, _cafe_id) OR public.has_cafe_staff_role(_u, _cafe_id, 'cashier')) THEN
    RAISE EXCEPTION 'Not authorised'; END IF;
  INSERT INTO public.cash_drawer_transactions (cafe_id, transaction_type, amount, created_by, notes)
  VALUES (_cafe_id, 'open', _opening_amount, COALESCE(_staff_user_id, _u), _notes) RETURNING id INTO _id;
  RETURN _id;
END $$;

COMMENT ON FUNCTION public.open_cash_drawer IS 'Function to handle open_cash_drawer';

CREATE OR REPLACE FUNCTION public.close_cash_drawer(_cafe_id UUID, _closing_amount NUMERIC, _staff_user_id UUID DEFAULT NULL, _notes TEXT DEFAULT NULL)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _id UUID;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT (public.is_cafe_owner(_u, _cafe_id) OR public.has_cafe_staff_role(_u, _cafe_id, 'cashier')) THEN
    RAISE EXCEPTION 'Not authorised'; END IF;
  INSERT INTO public.cash_drawer_transactions (cafe_id, transaction_type, amount, created_by, notes)
  VALUES (_cafe_id, 'close', _closing_amount, COALESCE(_staff_user_id, _u), _notes) RETURNING id INTO _id;
  RETURN _id;
END $$;

COMMENT ON FUNCTION public.close_cash_drawer IS 'Function to handle close_cash_drawer';

CREATE OR REPLACE FUNCTION public.get_cash_drawer_summary(_cafe_id UUID, _date DATE DEFAULT CURRENT_DATE)
RETURNS TABLE(opening_balance NUMERIC, closing_balance NUMERIC, total_sales NUMERIC,
  total_refunds NUMERIC, cash_in NUMERIC, cash_out NUMERIC, expected_balance NUMERIC, discrepancy NUMERIC)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _open RECORD; _close RECORD;
BEGIN
  SELECT amount, new_balance INTO _open FROM public.cash_drawer_transactions
  WHERE cafe_id = _cafe_id AND transaction_type = 'open' AND DATE(created_at) = _date ORDER BY created_at LIMIT 1;
  SELECT amount, new_balance INTO _close FROM public.cash_drawer_transactions
  WHERE cafe_id = _cafe_id AND transaction_type = 'close' AND DATE(created_at) = _date ORDER BY created_at DESC LIMIT 1;
  RETURN QUERY SELECT COALESCE(_open.new_balance, 0), COALESCE(_close.new_balance, 0),
    COALESCE(SUM(CASE WHEN transaction_type = 'sale' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN transaction_type = 'refund' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN transaction_type = 'cash_in' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN transaction_type = 'cash_out' THEN amount ELSE 0 END), 0),
    COALESCE(_open.new_balance, 0) + COALESCE(SUM(CASE WHEN transaction_type IN ('sale','cash_in') THEN amount ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN transaction_type IN ('refund','cash_out') THEN amount ELSE 0 END), 0),
    COALESCE(_close.new_balance, 0) - (COALESCE(_open.new_balance, 0)
      + COALESCE(SUM(CASE WHEN transaction_type IN ('sale','cash_in') THEN amount ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN transaction_type IN ('refund','cash_out') THEN amount ELSE 0 END), 0))
  FROM public.cash_drawer_transactions WHERE cafe_id = _cafe_id AND DATE(created_at) = _date
    AND transaction_type IN ('sale','refund','cash_in','cash_out');
END $$;

COMMENT ON FUNCTION public.get_cash_drawer_summary IS 'Purpose: Summarize cash drawer transactions. Security: DEFINER. Caller: authenticated.';

CREATE OR REPLACE FUNCTION public.is_on_shift(_user_id UUID, _cafe_id UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_shifts s
    WHERE s.user_id = _user_id AND s.cafe_id = _cafe_id AND s.clock_out_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.staff_breaks b
         WHERE b.shift_id = s.id AND b.ended_at IS NULL
      )
  );
$$;
COMMENT ON FUNCTION public.is_on_shift IS 'Purpose: Checks if staff is on shift. Security: DEFINER. Caller: Internal/RLS.';

CREATE OR REPLACE FUNCTION public.role_on_shift_count(_cafe_id UUID, _role public.app_role)
RETURNS INT LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COUNT(*)::int
  FROM public.cafe_staff cs
  WHERE cs.cafe_id = _cafe_id AND cs.role = _role AND cs.status = 'active'
    AND public.is_on_shift(cs.user_id, _cafe_id);
$$;
COMMENT ON FUNCTION public.role_on_shift_count IS 'Purpose: Counts active staff on shift by role. Security: DEFINER. Caller: Internal.';

CREATE OR REPLACE FUNCTION public.can_user_act_on(_user_id UUID, _cafe_id UUID, _action TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _role public.app_role;
BEGIN
  IF _user_id IS NULL THEN RETURN false; END IF;
  IF public.is_cafe_owner(_user_id, _cafe_id) THEN RETURN true; END IF;
  SELECT cs.role INTO _role FROM public.cafe_staff cs
   WHERE cs.user_id = _user_id AND cs.cafe_id = _cafe_id AND cs.status = 'active' LIMIT 1;
  IF _role IS NULL THEN RETURN false; END IF;
  IF _role = 'manager' THEN RETURN true; END IF;
  CASE _action
    WHEN 'accept' THEN RETURN _role = 'chef'
          OR (_role IN ('cashier','waiter') AND public.role_on_shift_count(_cafe_id,'chef') = 0);
    WHEN 'prepare' THEN RETURN _role = 'chef';
    WHEN 'ready' THEN RETURN _role = 'chef';
    WHEN 'set_eta' THEN RETURN _role = 'chef';
    WHEN 'serve' THEN RETURN _role IN ('cashier','waiter')
          OR (_role = 'chef' AND public.role_on_shift_count(_cafe_id,'cashier') = 0
                              AND public.role_on_shift_count(_cafe_id,'waiter') = 0);
    WHEN 'complete' THEN RETURN _role IN ('cashier','waiter')
          OR (_role = 'chef' AND public.role_on_shift_count(_cafe_id,'cashier') = 0
                              AND public.role_on_shift_count(_cafe_id,'waiter') = 0);
    WHEN 'payment' THEN RETURN _role = 'cashier'
          OR (_role = 'waiter' AND public.role_on_shift_count(_cafe_id,'cashier') = 0)
          OR (_role = 'chef' AND public.role_on_shift_count(_cafe_id,'cashier') = 0
                              AND public.role_on_shift_count(_cafe_id,'waiter') = 0);
    WHEN 'cancel' THEN RETURN _role IN ('cashier','waiter','chef');
    WHEN 'reassign' THEN RETURN false;
    ELSE RETURN false;
  END CASE;
END $$;
COMMENT ON FUNCTION public.can_user_act_on IS 'Purpose: Permission check for order actions based on staff role. Security: DEFINER. Caller: Internal/RPC.';


-- ─────────────────────────────────────────────
-- Source: 03_policies.sql
-- ─────────────────────────────────────────────
-- Migration for staff domain policies

CREATE POLICY shifts_self_insert ON public.staff_shifts FOR INSERT WITH CHECK ((select auth.uid()) = user_id);
COMMENT ON POLICY "shifts_self_insert" ON public.staff_shifts IS 'Policy shifts_self_insert for staff_shifts';

CREATE POLICY shifts_self_update ON public.staff_shifts FOR UPDATE USING ((select auth.uid()) = user_id);
COMMENT ON POLICY "shifts_self_update" ON public.staff_shifts IS 'Policy shifts_self_update for staff_shifts';

CREATE POLICY breaks_self_read ON public.staff_breaks FOR SELECT USING ((select auth.uid()) = user_id);
COMMENT ON POLICY "breaks_self_read" ON public.staff_breaks IS 'Policy breaks_self_read for staff_breaks';

CREATE POLICY breaks_owner_read ON public.staff_breaks FOR SELECT USING (public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY "breaks_owner_read" ON public.staff_breaks IS 'Policy breaks_owner_read for staff_breaks';

CREATE POLICY breaks_self_insert ON public.staff_breaks FOR INSERT WITH CHECK ((select auth.uid()) = user_id);
COMMENT ON POLICY "breaks_self_insert" ON public.staff_breaks IS 'Policy breaks_self_insert for staff_breaks';

CREATE POLICY breaks_self_update ON public.staff_breaks FOR UPDATE USING ((select auth.uid()) = user_id);
COMMENT ON POLICY "breaks_self_update" ON public.staff_breaks IS 'Policy breaks_self_update for staff_breaks';

CREATE POLICY cash_coll_owner_read ON public.cash_collections FOR SELECT USING (public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY "cash_coll_owner_read" ON public.cash_collections IS 'Policy cash_coll_owner_read for cash_collections';

CREATE POLICY cash_coll_staff_read ON public.cash_collections FOR SELECT USING (staff_id = (select auth.uid()));
COMMENT ON POLICY "cash_coll_staff_read" ON public.cash_collections IS 'Policy cash_coll_staff_read for cash_collections';


COMMIT;

-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000005_booking
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_tables.sql
-- ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  customer_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  booking_date DATE NOT NULL,
  booking_time TEXT NOT NULL,
  persons INT NOT NULL DEFAULT 1,
  status public.booking_status NOT NULL DEFAULT 'pending',
  notes TEXT,
  checked_in_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  table_no TEXT,
  confirmed_at TIMESTAMPTZ,
  confirmed_by UUID,
  waitlist_position INTEGER,
  waitlist_added_at TIMESTAMPTZ,
  waitlist_promoted_at TIMESTAMPTZ,
  estimated_wait_time_minutes INTEGER,
  waitlist_notes TEXT,
  no_show_count INTEGER NOT NULL DEFAULT 0,
  total_visits INTEGER NOT NULL DEFAULT 0,
  average_spend NUMERIC(10,2),
  preferred_time TEXT,
  special_requests TEXT,
  waitlist_status public.waitlist_status,
  checked_out_at TIMESTAMPTZ,
  CONSTRAINT valid_booking_status CHECK (status IN ('pending','confirmed','checked_in','cancelled','no_show','completed')),
  CONSTRAINT positive_persons CHECK (persons > 0)
);

CREATE TABLE IF NOT EXISTS public.tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  table_number VARCHAR(20) NOT NULL,
  table_name VARCHAR(100),
  capacity INTEGER NOT NULL DEFAULT 2,
  status public.table_status NOT NULL DEFAULT 'available',
  current_order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  current_booking_id UUID REFERENCES public.bookings(id) ON DELETE SET NULL,
  location_description TEXT,
  qr_code_url TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  qr_code_generated_at TIMESTAMPTZ,
  UNIQUE(cafe_id, table_number)
);

CREATE INDEX IF NOT EXISTS idx_bookings_cafe_date ON public.bookings(cafe_id, booking_date);
CREATE INDEX IF NOT EXISTS idx_bookings_customer ON public.bookings(customer_user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_cafe_date_time ON public.bookings(cafe_id, booking_date, booking_time);
CREATE INDEX IF NOT EXISTS idx_bookings_waitlist_status ON public.bookings(waitlist_status) WHERE waitlist_status IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_waitlist_position ON public.bookings(waitlist_position) WHERE waitlist_position IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_analytics_date ON public.bookings(cafe_id, booking_date);
CREATE INDEX IF NOT EXISTS idx_bookings_customer_history ON public.bookings(customer_user_id, cafe_id, booking_date);

CREATE INDEX IF NOT EXISTS idx_tables_cafe_id ON public.tables(cafe_id);
CREATE INDEX IF NOT EXISTS idx_tables_status ON public.tables(status);
CREATE INDEX IF NOT EXISTS idx_tables_current_order ON public.tables(current_order_id) WHERE current_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tables_current_booking ON public.tables(current_booking_id) WHERE current_booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tables_qr_code_url ON public.tables(qr_code_url) WHERE qr_code_url IS NOT NULL;

DROP TRIGGER IF EXISTS trg_bookings_touch ON public.bookings;
CREATE TRIGGER trg_bookings_touch BEFORE UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS update_tables_updated_at ON public.tables;
CREATE TRIGGER update_tables_updated_at BEFORE UPDATE ON public.tables FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ─────────────────────────────────────────────
-- Source: 02_functions.sql
-- ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.check_slot_availability(_cafe_id UUID, _date DATE, _time TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE _cap INTEGER; _taken INTEGER;
BEGIN
  SELECT slot_capacity INTO _cap FROM public.cafes WHERE id = _cafe_id;
  IF _cap IS NULL THEN _cap := 4; END IF;
  SELECT COALESCE(SUM(persons), 0) INTO _taken FROM public.bookings
  WHERE cafe_id = _cafe_id AND booking_date = _date AND booking_time = _time AND status NOT IN ('cancelled','no_show');
  RETURN jsonb_build_object('capacity', _cap * 8, 'taken', _taken, 'remaining', GREATEST(0, _cap * 8 - _taken));
END $$;
COMMENT ON FUNCTION public.check_slot_availability IS 'Checks available slot capacity for a specific date and time.';

CREATE OR REPLACE FUNCTION public.create_booking_atomic(
  _cafe_id UUID, _customer_user_id UUID, _customer_name TEXT, _customer_phone TEXT,
  _booking_date DATE, _booking_time TEXT, _persons INTEGER, _notes TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _booking_id UUID; _existing_count INTEGER; _slot_capacity INTEGER;
BEGIN
  IF (select auth.uid()) IS NULL OR (select auth.uid()) != _customer_user_id THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF _persons < 1 OR _persons > 20 THEN RAISE EXCEPTION 'Invalid party size'; END IF;
  SELECT slot_capacity INTO _slot_capacity FROM public.cafes WHERE id = _cafe_id FOR UPDATE;
  IF _slot_capacity IS NULL THEN _slot_capacity := 4; END IF;
  CREATE TEMP TABLE _locked_bookings ON COMMIT DROP AS
    SELECT id, persons FROM public.bookings
    WHERE cafe_id = _cafe_id AND booking_date = _booking_date AND booking_time = _booking_time
      AND status NOT IN ('cancelled', 'no_show') FOR UPDATE;
  SELECT COALESCE(SUM(persons), 0) INTO _existing_count FROM _locked_bookings;
  IF _existing_count + _persons > _slot_capacity * 8 THEN RAISE EXCEPTION 'Time slot fully booked'; END IF;
  INSERT INTO public.bookings (cafe_id, customer_user_id, customer_name, customer_phone,
    booking_date, booking_time, persons, notes, status)
  VALUES (_cafe_id, _customer_user_id, _customer_name, _customer_phone,
    _booking_date, _booking_time, _persons, _notes, 'confirmed')
  RETURNING id INTO _booking_id;
  RETURN _booking_id;
END $$;
COMMENT ON FUNCTION public.create_booking_atomic IS 'Atomically creates a new booking ensuring slot capacity is not exceeded.';

CREATE OR REPLACE FUNCTION public.add_to_waitlist(
  _cafe_id UUID, _customer_user_id UUID, _customer_name TEXT, _customer_phone TEXT,
  _booking_date DATE, _booking_time TEXT, _persons INTEGER,
  _notes TEXT DEFAULT NULL, _special_requests TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _booking_id UUID; _max_pos INTEGER;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() != _customer_user_id THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT COALESCE(MAX(waitlist_position), 0) INTO _max_pos FROM public.bookings
  WHERE cafe_id = _cafe_id AND booking_date = _booking_date AND booking_time = _booking_time AND waitlist_status = 'active';
  INSERT INTO public.bookings (cafe_id, customer_user_id, customer_name, customer_phone,
    booking_date, booking_time, persons, notes, status, waitlist_status, waitlist_position, waitlist_added_at, special_requests)
  VALUES (_cafe_id, _customer_user_id, _customer_name, _customer_phone,
    _booking_date, _booking_time, _persons, _notes, 'pending', 'active', _max_pos + 1, now(), _special_requests)
  RETURNING id INTO _booking_id;
  RETURN _booking_id;
END $$;
COMMENT ON FUNCTION public.add_to_waitlist IS 'Adds a customer to the waitlist for a specific time slot.';

CREATE OR REPLACE FUNCTION public.promote_waitlist_booking(_booking_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _cafe_id UUID; _booking_date DATE; _booking_time TEXT;
BEGIN
  SELECT cafe_id, booking_date, booking_time INTO _cafe_id, _booking_date, _booking_time
  FROM public.bookings WHERE id = _booking_id AND waitlist_status = 'active' AND status = 'pending';
  IF NOT FOUND THEN RETURN FALSE; END IF;
  UPDATE public.bookings SET status = 'confirmed', waitlist_status = 'promoted',
    waitlist_promoted_at = now(), estimated_wait_time_minutes = NULL WHERE id = _booking_id;
  UPDATE public.bookings b SET waitlist_position = b2.new_pos FROM (
    SELECT id, ROW_NUMBER() OVER (ORDER BY waitlist_added_at) AS new_pos FROM public.bookings
    WHERE cafe_id = _cafe_id AND booking_date = _booking_date AND booking_time = _booking_time
      AND waitlist_status = 'active' AND status = 'pending'
  ) b2 WHERE b.id = b2.id;
  UPDATE public.bookings SET estimated_wait_time_minutes = waitlist_position * 15
  WHERE cafe_id = _cafe_id AND booking_date = _booking_date AND booking_time = _booking_time
    AND waitlist_status = 'active' AND status = 'pending';
  RETURN TRUE;
END $$;
COMMENT ON FUNCTION public.promote_waitlist_booking IS 'Promotes a booking from the waitlist to confirmed status and adjusts positions.';

CREATE OR REPLACE FUNCTION public.get_waitlist_analytics(_cafe_id UUID, _start_date DATE DEFAULT NULL, _end_date DATE DEFAULT NULL)
RETURNS TABLE(total_waitlist_bookings BIGINT, average_wait_time_minutes NUMERIC, promotion_rate NUMERIC,
  average_party_size NUMERIC, peak_waitlist_time TEXT, most_common_party_size INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (select auth.uid()) IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  RETURN QUERY
  WITH wd AS (
    SELECT *, CASE WHEN waitlist_status = 'promoted' THEN 1 ELSE 0 END AS promoted
    FROM public.bookings WHERE cafe_id = _cafe_id AND waitlist_position IS NOT NULL
      AND (_start_date IS NULL OR booking_date >= _start_date) AND (_end_date IS NULL OR booking_date <= _end_date)
  )
  SELECT COUNT(*)::BIGINT, AVG(estimated_wait_time_minutes), AVG(promoted::INTEGER) * 100,
    AVG(persons), MODE() WITHIN GROUP (ORDER BY booking_time), MODE() WITHIN GROUP (ORDER BY persons)::INTEGER
  FROM wd;
END $$;
COMMENT ON FUNCTION public.get_waitlist_analytics IS 'Retrieves analytics data for waitlist bookings within a date range.';

CREATE OR REPLACE FUNCTION public.send_booking_reminder(_booking_id UUID, _reminder_type TEXT DEFAULT 'upcoming')
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _customer_user_id UUID; _cafe_id UUID; _booking_date DATE; _booking_time TEXT; _message TEXT;
BEGIN
  SELECT customer_user_id, cafe_id, booking_date, booking_time
  INTO _customer_user_id, _cafe_id, _booking_date, _booking_time
  FROM public.bookings WHERE id = _booking_id;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  CASE _reminder_type
    WHEN 'upcoming' THEN _message := format('Reminder: Your booking at %s is scheduled for %s at %s.',
      (SELECT name FROM public.cafes WHERE id = _cafe_id), _booking_date, _booking_time);
    WHEN 'waitlist_promoted' THEN _message := format('Your waitlist booking is confirmed for %s at %s.', _booking_date, _booking_time);
    WHEN 'tomorrow' THEN _message := format('Reminder: Your booking is tomorrow (%s) at %s.', _booking_date, _booking_time);
    ELSE _message := format('Reminder about your booking on %s at %s.', _booking_date, _booking_time);
  END CASE;
  INSERT INTO public.notifications (owner_user_id, cafe_id, title, body, kind, related_id)
  VALUES (_customer_user_id, _cafe_id, 'Booking Reminder', _message, 'info', _booking_id);
  RETURN TRUE;
END $$;
COMMENT ON FUNCTION public.send_booking_reminder IS 'Sends a booking reminder notification to the customer.';

CREATE OR REPLACE FUNCTION public.get_booking_analytics_dashboard(_cafe_id UUID, _days_back INTEGER DEFAULT 30)
RETURNS TABLE(total_bookings BIGINT, confirmed_bookings BIGINT, waitlist_bookings BIGINT,
  no_show_count BIGINT, cancellation_rate NUMERIC, average_party_size NUMERIC,
  peak_hour TEXT, most_popular_day TEXT, revenue_from_bookings NUMERIC, repeat_customer_rate NUMERIC)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN QUERY
  WITH bs AS (
    SELECT b.*, o.total_amount AS order_amount,
      LAG(b.customer_user_id) OVER (PARTITION BY b.customer_user_id ORDER BY b.created_at) AS prev_booking
    FROM public.bookings b LEFT JOIN public.orders o ON o.customer_user_id = b.customer_user_id
      AND o.cafe_id = b.cafe_id AND o.created_at::DATE = b.booking_date
    WHERE b.cafe_id = _cafe_id AND b.booking_date >= CURRENT_DATE - (_days_back || ' days')::INTERVAL
  ), agg AS (
    SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'confirmed') AS confirmed,
      COUNT(*) FILTER (WHERE waitlist_position IS NOT NULL) AS waitlist,
      COUNT(*) FILTER (WHERE status = 'no_show') AS no_shows,
      COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled,
      AVG(persons) AS avg_party,
      MODE() WITHIN GROUP (ORDER BY EXTRACT(HOUR FROM booking_time::TIME)) AS peak_h,
      MODE() WITHIN GROUP (ORDER BY EXTRACT(DOW FROM booking_date)) AS peak_d,
      SUM(COALESCE(order_amount, 0)) AS revenue,
      COUNT(DISTINCT customer_user_id) AS unique_c,
      COUNT(DISTINCT customer_user_id) FILTER (WHERE prev_booking IS NOT NULL) AS repeat_c
    FROM bs
  )
  SELECT total::BIGINT, confirmed::BIGINT, waitlist::BIGINT, no_shows::BIGINT,
    (cancelled::NUMERIC / NULLIF(total, 0) * 100), avg_party,
    LPAD(peak_h::TEXT, 2, '0') || ':00',
    CASE peak_d WHEN 0 THEN 'Sunday' WHEN 1 THEN 'Monday' WHEN 2 THEN 'Tuesday'
      WHEN 3 THEN 'Wednesday' WHEN 4 THEN 'Thursday' WHEN 5 THEN 'Friday' WHEN 6 THEN 'Saturday' END,
    revenue, (repeat_c::NUMERIC / NULLIF(unique_c, 0) * 100)
  FROM agg;
END $$;
COMMENT ON FUNCTION public.get_booking_analytics_dashboard IS 'Provides analytics dashboard metrics for cafe bookings over a specified period.';

CREATE OR REPLACE FUNCTION public.update_table_status(_table_id UUID, _status public.table_status,
  _order_id UUID DEFAULT NULL, _booking_id UUID DEFAULT NULL)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _t RECORD;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _t FROM public.tables WHERE id = _table_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Table not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _t.cafe_id) OR public.is_active_cafe_staff(_u, _t.cafe_id)) THEN
    RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.tables SET status = _status, current_order_id = _order_id, current_booking_id = _booking_id,
    updated_at = now() WHERE id = _table_id;
  RETURN _table_id;
END $$;
COMMENT ON FUNCTION public.update_table_status IS 'Updates the status, current order, and booking of a specific table.';

CREATE OR REPLACE FUNCTION public.get_available_tables(_cafe_id UUID, _persons INTEGER,
  _booking_date DATE DEFAULT NULL, _booking_time TIME DEFAULT NULL)
RETURNS TABLE(table_id UUID, table_number VARCHAR, table_name VARCHAR, capacity INTEGER,
  status public.table_status, location_description TEXT)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  RETURN QUERY SELECT t.id, t.table_number, t.table_name, t.capacity, t.status, t.location_description
  FROM public.tables t WHERE t.cafe_id = _cafe_id AND t.status IN ('available', 'reserved')
    AND t.capacity >= _persons
    AND (_booking_date IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.bookings b WHERE b.id = t.current_booking_id
        AND b.booking_date = _booking_date
        AND (_booking_time IS NULL OR b.booking_time::TIME = _booking_time)
        AND b.status IN ('confirmed', 'checked_in')
    ))
  ORDER BY t.capacity, t.table_number;
END $$;
COMMENT ON FUNCTION public.get_available_tables IS 'Retrieves a list of available tables for a given capacity and time.';

CREATE OR REPLACE FUNCTION public.generate_table_qr_code(table_id UUID, cafe_id UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := auth.uid(); _t RECORD; _slug TEXT; _url TEXT;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _t FROM public.tables WHERE id = generate_table_qr_code.table_id AND public.tables.cafe_id = generate_table_qr_code.cafe_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Table not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, generate_table_qr_code.cafe_id) OR public.is_active_cafe_staff(_u, generate_table_qr_code.cafe_id)) THEN
    RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT c.slug INTO _slug FROM public.cafes c WHERE c.id = generate_table_qr_code.cafe_id;
  _url := public.get_site_url() || '/c/' || _slug || '?table=' || _t.table_number;
  UPDATE public.tables SET qr_code_url = _url, qr_code_generated_at = now() WHERE id = generate_table_qr_code.table_id;
  RETURN _url;
END $$;
COMMENT ON FUNCTION public.generate_table_qr_code IS 'Generates and stores a QR code URL for a specific table.';


-- ─────────────────────────────────────────────
-- Source: 03_policies.sql
-- ─────────────────────────────────────────────

ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tables ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bookings_read" ON public.bookings;
CREATE POLICY "bookings_read" ON public.bookings FOR SELECT
USING ((select auth.uid()) = customer_user_id OR (select public.is_cafe_owner((select auth.uid()), cafe_id)) OR (select public.is_active_cafe_staff((select auth.uid()), cafe_id)));
COMMENT ON POLICY "bookings_read" ON public.bookings IS 'Allow reading bookings for customer, owner, or staff';

DROP POLICY IF EXISTS "bookings_insert" ON public.bookings;
CREATE POLICY "bookings_insert" ON public.bookings FOR INSERT
WITH CHECK ((select auth.uid()) = customer_user_id);
COMMENT ON POLICY "bookings_insert" ON public.bookings IS 'Allow inserting bookings for customer';

DROP POLICY IF EXISTS "bookings_update" ON public.bookings;
CREATE POLICY "bookings_update" ON public.bookings FOR UPDATE
USING ((select public.is_cafe_owner((select auth.uid()), cafe_id)) OR (select auth.uid()) = customer_user_id);
COMMENT ON POLICY "bookings_update" ON public.bookings IS 'Allow updating bookings for owner or customer';

DROP POLICY IF EXISTS "tables_owner_all" ON public.tables;
CREATE POLICY "tables_owner_all" ON public.tables FOR ALL
USING ((select public.is_cafe_owner((select auth.uid()), cafe_id)) OR (select public.has_cafe_staff_role((select auth.uid()), cafe_id, 'manager')) OR (select public.is_active_cafe_staff((select auth.uid()), cafe_id)));
COMMENT ON POLICY "tables_owner_all" ON public.tables IS 'Allow all actions on tables for owner or staff';


COMMIT;

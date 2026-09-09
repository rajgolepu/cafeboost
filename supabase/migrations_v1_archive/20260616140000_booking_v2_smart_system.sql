-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260616140000_booking_v2_smart_system.sql
--
-- Phase 2: Make the booking system match OpenTable/Resy/Tock quality.
--   - get_available_slots_for_cafe — per-slot availability + popularity
--   - modify_booking_atomic — customer self-modify (time/party/table)
--   - join_waitlist — opt-in waitlist when slot full
--   - leave_waitlist — opt-out
--   - cancel_booking_with_reason — tracks cancellation reason + no-show
--     penalty tracking
--   - Add bookings.occasion + bookings.requests + bookings.cancellation_reason
--   - Cafe table_tags column for smart filtering (window/quiet/outlet/etc.)
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─── 1. New columns ──────────────────────────────────────────────────
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS occasion TEXT,
  ADD COLUMN IF NOT EXISTS requests TEXT[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- Per-table tags for smart filtering
ALTER TABLE public.tables
  ADD COLUMN IF NOT EXISTS table_tags TEXT[] DEFAULT '{}';
COMMENT ON COLUMN public.tables.table_tags IS 'Tags like window,quiet,outlet,booth,patio,group,bar,highchair_accessible,wheelchair_accessible';

-- Cafe no-show policy settings
ALTER TABLE public.cafes
  ADD COLUMN IF NOT EXISTS no_show_grace_count INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS no_show_fee_inr NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS avg_visit_minutes INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS quiet_hours JSONB DEFAULT NULL;
COMMENT ON COLUMN public.cafes.quiet_hours IS 'e.g. {"mon":["14:00-17:00"]} — slots in these windows are flagged "Quiet hour"';

-- ─── 2. get_available_slots_for_cafe ─────────────────────────────────
-- Returns: array of { time, total_tables, available_tables, remaining_seats,
--                      is_quiet_hour, is_popular }
--   is_popular = top-3 most-booked slots at this cafe (historical)
CREATE OR REPLACE FUNCTION public.get_available_slots_for_cafe(
  _cafe_id UUID, _booking_date DATE, _persons INTEGER
) RETURNS TABLE(
  time_slot TEXT,
  total_tables INTEGER,
  available_tables INTEGER,
  remaining_seats INTEGER,
  is_quiet_hour BOOLEAN,
  is_popular BOOLEAN
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _duration_min INTEGER;
  _day_key TEXT;
  _day_config JSONB;
  _open_time TIME;
  _close_time TIME;
  _is_closed BOOLEAN;
  _quiet_hours JSONB;
  _slot TIME;
  _total INTEGER;
  _avail INTEGER;
  _seats INTEGER;
  _popular_times TEXT[];
  _slot_count INTEGER := 0;
BEGIN
  SELECT booking_duration_minutes, opening_hours, quiet_hours
    INTO _duration_min, _day_config, _quiet_hours
  FROM public.cafes WHERE id = _cafe_id;
  IF _duration_min IS NULL THEN _duration_min := 90; END IF;

  -- Get opening hours for this day
  _day_key := to_char(_booking_date, 'dy');
  _is_closed := COALESCE((_day_config -> _day_key ->> 'closed')::BOOLEAN, FALSE);
  IF _is_closed THEN RETURN; END IF;

  _open_time := COALESCE((_day_config -> _day_key ->> 'open')::TIME, '08:00'::TIME);
  _close_time := COALESCE((_day_config -> _day_key ->> 'close')::TIME, '22:00'::TIME);

  -- Get the 3 most-booked time slots historically (popular)
  SELECT array_agg(t ORDER BY t.cnt DESC) INTO _popular_times
  FROM (
    SELECT booking_time::TEXT AS t, COUNT(*) AS cnt
    FROM public.bookings
    WHERE cafe_id = _cafe_id AND status IN ('confirmed', 'checked_in', 'completed')
    GROUP BY booking_time
    ORDER BY cnt DESC
    LIMIT 3
  ) t;

  -- Get total tables + capacity for this cafe
  SELECT COUNT(*), COALESCE(SUM(capacity), 0)
    INTO _total, _seats
  FROM public.tables
  WHERE cafe_id = _cafe_id AND status IN ('available', 'reserved');

  _slot := _open_time;
  WHILE _slot < _close_time LOOP
    _avail := (
      SELECT COUNT(*) FROM public.tables t
      WHERE t.cafe_id = _cafe_id
        AND t.status IN ('available', 'reserved')
        AND t.capacity >= _persons
        AND NOT EXISTS (
          SELECT 1 FROM public.bookings b
          WHERE b.cafe_id = _cafe_id
            AND b.table_no = t.table_number
            AND b.booking_date = _booking_date
            AND b.status IN ('confirmed', 'pending', 'checked_in')
            AND b.booking_time::TIME < (_slot + (_duration_min || ' minutes')::INTERVAL)
            AND (b.booking_time::TIME + (_duration_min || ' minutes')::INTERVAL) > _slot
        )
    );

    RETURN QUERY
    SELECT
      to_char(_slot, 'HH24:MI') AS time_slot,
      _total::INTEGER AS total_tables,
      _avail::INTEGER AS available_tables,
      _seats::INTEGER AS remaining_seats,
      _is_quiet_hour(_quiet_hours, _day_key, _slot) AS is_quiet_hour,
      (to_char(_slot, 'HH24:MI') = ANY(COALESCE(_popular_times, ARRAY[]::TEXT[]))) AS is_popular;
    _slot_count := _slot_count + 1;

    _slot := _slot + INTERVAL '30 minutes';
  END LOOP;
END $$;

-- Helper: is this slot in the cafe's quiet hours for this day?
CREATE OR REPLACE FUNCTION public._is_quiet_hour(
  _qh JSONB, _day_key TEXT, _slot TIME
) RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  _range TEXT;
  _start TIME;
  _end TIME;
BEGIN
  IF _qh IS NULL THEN RETURN FALSE; END IF;
  IF NOT (_qh ? _day_key) THEN RETURN FALSE; END IF;
  FOR _range IN SELECT jsonb_array_elements_text(_qh -> _day_key) LOOP
    _start := split_part(_range, '-', 1)::TIME;
    _end := split_part(_range, '-', 2)::TIME;
    IF _slot >= _start AND _slot < _end THEN RETURN TRUE; END IF;
  END LOOP;
  RETURN FALSE;
END $$;

GRANT EXECUTE ON FUNCTION public.get_available_slots_for_cafe(UUID, DATE, INTEGER) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public._is_quiet_hour(JSONB, TEXT, TIME) TO authenticated, anon;

-- ─── 3. modify_booking_atomic ────────────────────────────────────────
-- Customer can change date/time/party/table on a confirmed/pending booking.
-- Validates overlap if table is changed.
-- Refuses if booking is <30 min away (must cancel + rebook).
CREATE OR REPLACE FUNCTION public.modify_booking_atomic(
  _booking_id UUID,
  _new_date DATE DEFAULT NULL,
  _new_time TEXT DEFAULT NULL,
  _new_persons INTEGER DEFAULT NULL,
  _new_table_no TEXT DEFAULT NULL,
  _new_occasion TEXT DEFAULT NULL,
  _new_requests TEXT[] DEFAULT NULL
) RETURNS public.bookings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _row public.bookings;
  _cafe_id UUID;
  _caller UUID := auth.uid();
  _duration_min INTEGER;
  _start_time TIME;
  _end_time TIME;
  _new_start TIME;
  _new_end TIME;
BEGIN
  IF _caller IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  SELECT b.* INTO _row FROM public.bookings b WHERE b.id = _booking_id;
  IF _row.id IS NULL THEN RAISE EXCEPTION 'Booking not found'; END IF;

  _cafe_id := _row.cafe_id;

  -- Only the customer or the owner can modify
  IF _row.customer_user_id != _caller AND NOT public.is_cafe_owner(_caller, _cafe_id) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  -- Refuse if booking is too close (< 30 min)
  IF _row.booking_date = CURRENT_DATE AND _row.booking_time::TIME < (CURRENT_TIME + INTERVAL '30 minutes') THEN
    RAISE EXCEPTION 'Too close to booking time. Please cancel and rebook.';
  END IF;

  -- Only confirmed/pending can be modified
  IF _row.status NOT IN ('confirmed', 'pending') THEN
    RAISE EXCEPTION 'Cannot modify a % booking', _row.status;
  END IF;

  SELECT booking_duration_minutes INTO _duration_min FROM public.cafes WHERE id = _cafe_id;
  IF _duration_min IS NULL THEN _duration_min := 90; END IF;

  -- Validate new table if changing
  IF _new_table_no IS NOT NULL AND _new_table_no != _row.table_no THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.tables
      WHERE cafe_id = _cafe_id
        AND table_number = _new_table_no
        AND capacity >= COALESCE(_new_persons, _row.persons)
    ) THEN
      RAISE EXCEPTION 'Table not found or too small for your party';
    END IF;

    _new_start := COALESCE(_new_time, _row.booking_time)::TIME;
    _new_end := _new_start + (_duration_min || ' minutes')::INTERVAL;

    IF EXISTS (
      SELECT 1 FROM public.bookings
      WHERE cafe_id = _cafe_id
        AND table_no = _new_table_no
        AND id != _booking_id
        AND booking_date = COALESCE(_new_date, _row.booking_date)
        AND status IN ('confirmed', 'pending', 'checked_in')
        AND booking_time::TIME < _new_end
        AND (booking_time::TIME + (_duration_min || ' minutes')::INTERVAL) > _new_start
    ) THEN
      RAISE EXCEPTION 'New table is already booked for that time';
    END IF;
  END IF;

  -- Apply changes
  UPDATE public.bookings
     SET
       booking_date = COALESCE(_new_date, booking_date),
       booking_time = COALESCE(_new_time, booking_time),
       persons = COALESCE(_new_persons, persons),
       table_no = CASE WHEN _new_table_no IS DISTINCT FROM table_no THEN _new_table_no ELSE table_no END,
       occasion = CASE WHEN _new_occasion IS DISTINCT FROM occasion THEN _new_occasion ELSE occasion END,
       requests = CASE WHEN _new_requests IS DISTINCT FROM NULL THEN _new_requests ELSE requests END,
       updated_at = now()
   WHERE id = _booking_id
   RETURNING * INTO _row;

  -- If table changed, free old table and reserve new
  IF _new_table_no IS NOT NULL AND _new_table_no != _row.table_no THEN
    -- Free old table
    IF _row.table_no IS NOT NULL THEN
      UPDATE public.tables
        SET status = 'available', current_booking_id = NULL, updated_at = now()
        WHERE cafe_id = _cafe_id AND table_number = _row.table_no;
    END IF;
    -- Reserve new table
    UPDATE public.tables
      SET status = 'reserved', current_booking_id = _booking_id, updated_at = now()
      WHERE cafe_id = _cafe_id AND table_number = _new_table_no;
  END IF;

  RETURN _row;
END $$;

GRANT EXECUTE ON FUNCTION public.modify_booking_atomic(UUID, DATE, TEXT, INTEGER, TEXT, TEXT, TEXT[]) TO authenticated;

-- ─── 4. join_waitlist ────────────────────────────────────────────────
-- Customer joins waitlist for a full slot. Returns waitlist_position.
CREATE OR REPLACE FUNCTION public.join_waitlist(
  _cafe_id UUID, _booking_date DATE, _booking_time TEXT, _persons INTEGER,
  _customer_name TEXT, _customer_phone TEXT DEFAULT NULL,
  _notes TEXT DEFAULT NULL
) RETURNS TABLE(booking_id UUID, waitlist_pos INTEGER, estimated_wait_minutes INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _caller UUID := auth.uid();
  _new_booking_id UUID;
  _existing_position INTEGER;
  _pos INTEGER;
BEGIN
  IF _caller IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  -- Check if already on waitlist for this slot
  SELECT b.id, b.waitlist_position INTO _new_booking_id, _existing_position
  FROM public.bookings b
  WHERE b.cafe_id = _cafe_id
    AND b.customer_user_id = _caller
    AND b.booking_date = _booking_date
    AND b.booking_time = _booking_time
    AND b.waitlist_status IS NOT NULL
    AND b.waitlist_status != 'left';
  IF _new_booking_id IS NOT NULL THEN
    RETURN QUERY SELECT _new_booking_id, COALESCE(_existing_position, 0), 15;
    RETURN;
  END IF;

  -- Compute next position
  SELECT COALESCE(MAX(b.waitlist_position), 0) + 1 INTO _pos
  FROM public.bookings b
  WHERE b.cafe_id = _cafe_id
    AND b.booking_date = _booking_date
    AND b.booking_time = _booking_time
    AND b.waitlist_status IS NOT NULL
    AND b.waitlist_status != 'left';

  -- Insert as waitlisted booking
  INSERT INTO public.bookings (
    cafe_id, customer_user_id, customer_name, customer_phone,
    booking_date, booking_time, persons, notes, status,
    waitlist_status, waitlist_position, waitlist_added_at
  ) VALUES (
    _cafe_id, _caller, _customer_name, _customer_phone,
    _booking_date, _booking_time, _persons, _notes, 'pending',
    'waiting', _pos, now()
  )
  RETURNING id INTO _new_booking_id;

  RETURN QUERY SELECT _new_booking_id, _pos, 15;
END $$;

GRANT EXECUTE ON FUNCTION public.join_waitlist(UUID, DATE, TEXT, INTEGER, TEXT, TEXT, TEXT) TO authenticated;

-- ─── 5. leave_waitlist ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.leave_waitlist(_booking_id UUID)
RETURNS public.bookings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _row public.bookings;
  _caller UUID := auth.uid();
BEGIN
  IF _caller IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  SELECT * INTO _row FROM public.bookings WHERE id = _booking_id;
  IF _row.id IS NULL THEN RAISE EXCEPTION 'Booking not found'; END IF;
  IF _row.customer_user_id != _caller AND NOT public.is_cafe_owner(_caller, _row.cafe_id) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;
  IF _row.waitlist_status IS NULL OR _row.waitlist_status = 'left' THEN
    RAISE EXCEPTION 'Not on waitlist';
  END IF;

  UPDATE public.bookings
     SET waitlist_status = 'left',
         waitlist_promoted_at = now(),
         status = 'cancelled',
         updated_at = now()
   WHERE id = _booking_id
   RETURNING * INTO _row;

  RETURN _row;
END $$;

GRANT EXECUTE ON FUNCTION public.leave_waitlist(UUID) TO authenticated;

-- ─── 6. Rewrite cancel_booking_atomic to support reason ──────────────
DROP FUNCTION IF EXISTS public.cancel_booking_atomic(UUID, TEXT);
CREATE OR REPLACE FUNCTION public.cancel_booking_atomic(
  _booking_id UUID, _reason TEXT DEFAULT NULL
) RETURNS public.bookings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _row public.bookings;
  _cafe_id UUID;
  _table_no TEXT;
  _caller UUID := auth.uid();
BEGIN
  IF _caller IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  SELECT b.cafe_id, b.customer_user_id, b.table_no
    INTO _cafe_id, _row.customer_user_id, _table_no
  FROM public.bookings b WHERE b.id = _booking_id;
  IF _cafe_id IS NULL THEN RAISE EXCEPTION 'Booking not found'; END IF;

  IF _row.customer_user_id != _caller AND NOT public.is_cafe_owner(_caller, _cafe_id) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  UPDATE public.bookings
     SET status = 'cancelled',
         cancellation_reason = _reason,
         cancelled_at = now(),
         cancelled_by = _caller,
         updated_at = now()
   WHERE id = _booking_id
   RETURNING * INTO _row;

  -- Free the assigned table
  IF _table_no IS NOT NULL THEN
    UPDATE public.tables
       SET status = 'available',
           current_booking_id = NULL,
           updated_at = now()
     WHERE cafe_id = _cafe_id AND table_number = _table_no;
  END IF;

  RETURN _row;
END $$;

GRANT EXECUTE ON FUNCTION public.cancel_booking_atomic(UUID, TEXT) TO authenticated;

-- ─── 7. Rewrite create_booking_atomic to accept occasion/requests ─────
DROP FUNCTION IF EXISTS public.create_booking_atomic(UUID, UUID, TEXT, TEXT, DATE, TEXT, INTEGER, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.create_booking_atomic(
  _cafe_id UUID, _customer_user_id UUID, _customer_name TEXT, _customer_phone TEXT,
  _booking_date DATE, _booking_time TEXT, _persons INTEGER, _notes TEXT DEFAULT NULL,
  _table_no TEXT DEFAULT NULL,
  _occasion TEXT DEFAULT NULL,
  _requests TEXT[] DEFAULT '{}'
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _booking_id UUID;
  _duration_min INTEGER;
  _start_time TIME;
  _end_time TIME;
  _accepts BOOLEAN;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) != _customer_user_id THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;
  IF _persons < 1 OR _persons > 20 THEN RAISE EXCEPTION 'Invalid party size'; END IF;

  SELECT accept_reservations, booking_duration_minutes
  INTO _accepts, _duration_min
  FROM public.cafes WHERE id = _cafe_id;

  IF _accepts IS NOT TRUE THEN
    RAISE EXCEPTION 'This cafe is not accepting reservations right now';
  END IF;
  IF _duration_min IS NULL THEN _duration_min := 90; END IF;

  _start_time := _booking_time::TIME;
  _end_time := _start_time + (_duration_min || ' minutes')::INTERVAL;

  -- If table specified, validate it exists and check for overlaps
  IF _table_no IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.tables
      WHERE cafe_id = _cafe_id AND table_number = _table_no AND capacity >= _persons
    ) THEN
      RAISE EXCEPTION 'Table not found or too small for your party';
    END IF;

    PERFORM 1 FROM public.bookings
    WHERE cafe_id = _cafe_id
      AND table_no = _table_no
      AND booking_date = _booking_date
      AND status IN ('confirmed', 'pending', 'checked_in')
      AND booking_time::TIME < _end_time
      AND (booking_time::TIME + (_duration_min || ' minutes')::INTERVAL) > _start_time
    FOR UPDATE;

    IF FOUND THEN
      RAISE EXCEPTION 'This table is already booked for that time';
    END IF;
  END IF;

  INSERT INTO public.bookings (
    cafe_id, customer_user_id, customer_name, customer_phone,
    booking_date, booking_time, persons, notes, table_no, status,
    occasion, requests
  ) VALUES (
    _cafe_id, _customer_user_id, _customer_name, _customer_phone,
    _booking_date, _booking_time, _persons, _notes, _table_no, 'confirmed',
    _occasion, _requests
  )
  RETURNING id INTO _booking_id;

  -- If a table was chosen, mark it reserved immediately
  IF _table_no IS NOT NULL THEN
    UPDATE public.tables
       SET status = 'reserved',
           current_booking_id = _booking_id,
           updated_at = now()
     WHERE cafe_id = _cafe_id AND table_number = _table_no;
  END IF;

  RETURN _booking_id;
END $$;

GRANT EXECUTE ON FUNCTION public.create_booking_atomic(UUID, UUID, TEXT, TEXT, DATE, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT[]) TO authenticated;

-- ─── 8. Re-apply RLS to allow customer to read own bookings incl. new cols
DROP POLICY IF EXISTS "bookings_read" ON public.bookings;
CREATE POLICY "bookings_read" ON public.bookings FOR SELECT
USING (
  (select auth.uid()) = customer_user_id
  OR (select public.is_cafe_owner((select auth.uid()), cafe_id))
  OR (select public.is_active_cafe_staff((select auth.uid()), cafe_id))
);
COMMENT ON POLICY "bookings_read" ON public.bookings IS 'Customer sees own bookings; cafe owner and staff see their cafe''s bookings';

-- Allow anon to use the new slot-finder RPC
GRANT EXECUTE ON FUNCTION public.get_available_slots_for_cafe(UUID, DATE, INTEGER) TO anon;

-- ─── 9. NOTIFY schema cache reload ──────────────────────────────────
NOTIFY pgrst, 'reload schema';

COMMIT;

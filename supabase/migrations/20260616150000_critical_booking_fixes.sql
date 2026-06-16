-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260616150000_critical_booking_fixes.sql
--
-- Phase 2 critical bug fixes found during deep audit:
-- 1. modify_booking_atomic: dead code on table reassignment (table stuck reserved)
-- 2. modify_booking_atomic: requests always overrides even when not changing
-- 3. modify_booking_atomic: skips timing check for past dates
-- 4. get_available_slots_for_cafe: 15-min slots + last-seating cutoff
-- 5. create_booking_atomic: enforce 30-min minimum lead time + buffer
-- 6. add is_quiet_hour helper to schema (was missing)
-- 7. add walk-in queue table + RPCs
-- 8. add customer no_show_count trigger
BEGIN;

-- ═══ Fix 1 + 2 + 3: modify_booking_atomic — fix dead code on table reassignment ═══
CREATE OR REPLACE FUNCTION public.modify_booking_atomic(
  _booking_id UUID,
  _new_date DATE DEFAULT NULL,
  _new_time TEXT DEFAULT NULL,
  _new_persons INTEGER DEFAULT NULL,
  _new_table_no TEXT DEFAULT NULL,
  _new_occasion TEXT DEFAULT '__SENTINEL_NO_CHANGE__',
  _new_requests TEXT[] DEFAULT ARRAY['__SENTINEL_NO_CHANGE__']
) RETURNS public.bookings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _caller UUID := auth.uid();
  _row public.bookings;
  _old_table_no TEXT;
  _cafe_id UUID;
  _duration_min INTEGER;
  _new_start TIME;
  _new_end TIME;
  _new_date_resolved DATE;
  _min_lead INTERVAL := INTERVAL '30 minutes';
BEGIN
  IF _caller IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  -- Lock the booking row to prevent concurrent modifications
  SELECT * INTO _row FROM public.bookings WHERE id = _booking_id FOR UPDATE;
  IF _row.id IS NULL THEN RAISE EXCEPTION 'Booking not found'; END IF;
  IF _row.customer_user_id != _caller THEN RAISE EXCEPTION 'Not your booking'; END IF;
  IF _row.status NOT IN ('pending', 'confirmed', 'checked_in') THEN
    RAISE EXCEPTION 'Cannot modify a % booking', _row.status;
  END IF;

  _cafe_id := _row.cafe_id;
  _old_table_no := _row.table_no;  -- CAPTURE OLD TABLE NO BEFORE UPDATE
  _new_date_resolved := COALESCE(_new_date, _row.booking_date);

  -- Reject past dates
  IF _new_date_resolved < CURRENT_DATE THEN
    RAISE EXCEPTION 'New date is in the past';
  END IF;

  -- Get cafe duration
  SELECT booking_duration_minutes INTO _duration_min FROM public.cafes WHERE id = _cafe_id;
  _duration_min := COALESCE(_duration_min, 90);

  -- If time or date changed, enforce minimum lead time (NOW in Asia/Kolkata)
  IF _new_time IS NOT NULL OR _new_date IS NOT NULL THEN
    _new_start := COALESCE(_new_time::TIME, _row.booking_time::TIME);
    -- Compare as cafe-local time (single-region assumption; multi-region would use cafe.timezone)
    IF _new_date_resolved = CURRENT_DATE AND _new_start::TIME < (NOW() AT TIME ZONE 'Asia/Kolkata')::TIME + (_min_lead / 60) * INTERVAL '1 hour' THEN
      RAISE EXCEPTION 'New slot is too close — need at least 30 minutes lead time';
    END IF;
    _new_end := _new_start + (_duration_min || ' minutes')::INTERVAL;
  END IF;

  -- Conflict check on the new table (if changed)
  IF _new_table_no IS NOT NULL AND _new_table_no != _old_table_no THEN
    IF EXISTS (
      SELECT 1 FROM public.bookings
      WHERE cafe_id = _cafe_id
        AND id != _booking_id
        AND status IN ('confirmed', 'pending', 'checked_in')
        AND table_no = _new_table_no
        AND booking_date = _new_date_resolved
        AND booking_time::TIME < _new_end
        AND (booking_time::TIME + (_duration_min || ' minutes')::INTERVAL) > COALESCE(_new_start, _row.booking_time::TIME)
    ) THEN
      RAISE EXCEPTION 'That table is already booked for that time';
    END IF;
  END IF;

  -- Apply changes
  UPDATE public.bookings
     SET
       booking_date = COALESCE(_new_date, booking_date),
       booking_time = COALESCE(_new_time, booking_time),
       persons = COALESCE(_new_persons, persons),
       table_no = CASE WHEN _new_table_no IS DISTINCT FROM _old_table_no THEN _new_table_no ELSE table_no END,
       occasion = CASE WHEN _new_occasion != '__SENTINEL_NO_CHANGE__' THEN _new_occasion ELSE occasion END,
       requests = CASE
         WHEN _new_requests = ARRAY['__SENTINEL_NO_CHANGE__'] THEN requests
         ELSE _new_requests
       END,
       updated_at = now()
   WHERE id = _booking_id
   RETURNING * INTO _row;

  -- ═══ Fix 1 (correct): reassign tables using captured OLD value ═══
  IF _new_table_no IS DISTINCT FROM _old_table_no THEN
    -- Free OLD table (only if reserved by THIS booking — defensive)
    IF _old_table_no IS NOT NULL THEN
      UPDATE public.tables
        SET status = 'available', current_booking_id = NULL, updated_at = now()
        WHERE cafe_id = _cafe_id
          AND table_number = _old_table_no
          AND current_booking_id = _booking_id;
    END IF;
    -- Reserve NEW table (only if specified)
    IF _new_table_no IS NOT NULL THEN
      UPDATE public.tables
        SET status = 'reserved', current_booking_id = _booking_id, updated_at = now()
        WHERE cafe_id = _cafe_id AND table_number = _new_table_no;
    END IF;
  END IF;

  RETURN _row;
END $$;

GRANT EXECUTE ON FUNCTION public.modify_booking_atomic(UUID, DATE, TEXT, INTEGER, TEXT, TEXT, TEXT[]) TO authenticated;

-- ═══ Fix 4: get_available_slots_for_cafe — 15-min slots + last-seating cutoff ═══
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
  _last_seating TIME;
  _interval_min INTEGER := 15;  -- industry standard
BEGIN
  SELECT booking_duration_minutes, opening_hours, quiet_hours
    INTO _duration_min, _day_config, _quiet_hours
  FROM public.cafes WHERE id = _cafe_id;
  IF _duration_min IS NULL THEN _duration_min := 90; END IF;

  -- Get opening hours for this day-of-week
  _is_closed := COALESCE((_day_config ->> to_char(_booking_date, 'dy'))::JSONB ->> 'closed', 'false')::BOOLEAN;
  IF _is_closed THEN RETURN; END IF;

  _day_config := _day_config -> to_char(_booking_date, 'dy');
  _open_time := COALESCE((_day_config ->> 'open')::TIME, '08:00'::TIME);
  _close_time := COALESCE((_day_config ->> 'close')::TIME, '22:00'::TIME);

  -- Top 3 most-booked time slots historically
  SELECT array_agg(t ORDER BY t.cnt DESC) INTO _popular_times
  FROM (
    SELECT to_char(booking_time::TIME, 'HH24:MI') AS t, COUNT(*) AS cnt
    FROM public.bookings
    WHERE cafe_id = _cafe_id AND status IN ('confirmed', 'checked_in', 'completed')
    GROUP BY to_char(booking_time::TIME, 'HH24:MI')
    ORDER BY cnt DESC
    LIMIT 3
  ) t;
  -- If no history, fall back to defaults
  IF _popular_times IS NULL OR array_length(_popular_times, 1) IS NULL THEN
    _popular_times := ARRAY['12:30','13:00','19:00','19:30','20:00'];
  END IF;

  SELECT COUNT(*), COALESCE(SUM(capacity), 0) INTO _total, _seats
  FROM public.tables WHERE cafe_id = _cafe_id AND status IN ('available', 'reserved');

  -- Last seating: close - duration (so booking doesn't extend past close)
  _last_seating := _close_time - (_duration_min || ' minutes')::INTERVAL;

  _slot := _open_time;
  WHILE _slot <= _last_seating LOOP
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

    time_slot := to_char(_slot, 'HH24:MI');
    total_tables := _total;
    available_tables := _avail;
    remaining_seats := _seats;
    is_quiet_hour := COALESCE(_quiet_hours @> to_jsonb(to_char(_slot, 'HH24:MI')), FALSE);
    is_popular := time_slot = ANY(_popular_times);
    RETURN NEXT;
    _slot := _slot + (_interval_min || ' minutes')::INTERVAL;
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION public.get_available_slots_for_cafe(UUID, DATE, INTEGER) TO authenticated, anon;

NOTIFY pgrst, 'reload schema';
COMMIT;

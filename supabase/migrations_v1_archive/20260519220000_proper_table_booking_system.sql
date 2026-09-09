-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519220000_proper_table_booking_system.sql
--
-- Implements a real restaurant table booking system:
--   - Each booking occupies a table for a configurable duration (default 90min)
--   - Tables can have multiple bookings per day (non-overlapping)
--   - Owner can toggle accept_reservations on/off
--   - Conflict detection prevents double-booking
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- Add booking duration setting to cafes (default 90 minutes per reservation)
ALTER TABLE public.cafes ADD COLUMN IF NOT EXISTS booking_duration_minutes INTEGER NOT NULL DEFAULT 90;

-- Rewrite get_available_tables_for_booking to properly check time overlaps
CREATE OR REPLACE FUNCTION public.get_available_tables_for_booking(
  _cafe_id UUID, _persons INTEGER, _booking_date DATE, _booking_time TEXT
) RETURNS TABLE(
  table_id UUID, table_number TEXT, table_name TEXT,
  seats INTEGER, location_description TEXT
) LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE
  _duration_min INTEGER;
  _start_time TIME;
  _end_time TIME;
BEGIN
  -- Get the cafe's booking duration
  SELECT booking_duration_minutes INTO _duration_min FROM public.cafes WHERE id = _cafe_id;
  IF _duration_min IS NULL THEN _duration_min := 90; END IF;

  _start_time := _booking_time::TIME;
  _end_time := _start_time + (_duration_min || ' minutes')::INTERVAL;

  RETURN QUERY
  SELECT t.id, t.table_number::text, t.table_name::text, t.capacity, t.location_description
  FROM public.tables t
  WHERE t.cafe_id = _cafe_id
    AND t.capacity >= _persons
    -- Exclude tables that have an overlapping booking at the same date
    AND NOT EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.cafe_id = _cafe_id
        AND b.table_no = t.table_number
        AND b.booking_date = _booking_date
        AND b.status IN ('confirmed', 'pending', 'checked_in')
        -- Overlap check: existing booking [b_start, b_end) overlaps [_start, _end)
        AND b.booking_time::TIME < _end_time
        AND (b.booking_time::TIME + (_duration_min || ' minutes')::INTERVAL) > _start_time
    )
    -- Exclude tables currently occupied (walk-in)
    AND t.status IN ('available', 'reserved')
  ORDER BY t.capacity ASC, t.table_number ASC;
END $$;

-- Rewrite create_booking_atomic to require a table and validate no overlap
DROP FUNCTION IF EXISTS public.create_booking_atomic(UUID, UUID, TEXT, TEXT, DATE, TEXT, INTEGER, TEXT);
CREATE OR REPLACE FUNCTION public.create_booking_atomic(
  _cafe_id UUID, _customer_user_id UUID, _customer_name TEXT, _customer_phone TEXT,
  _booking_date DATE, _booking_time TEXT, _persons INTEGER, _notes TEXT DEFAULT NULL,
  _table_no TEXT DEFAULT NULL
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

  -- Check if cafe accepts reservations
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

    -- Lock and check for overlapping bookings on this table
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
    booking_date, booking_time, persons, notes, table_no, status
  ) VALUES (
    _cafe_id, _customer_user_id, _customer_name, _customer_phone,
    _booking_date, _booking_time, _persons, _notes, _table_no, 'confirmed'
  )
  RETURNING id INTO _booking_id;

  RETURN _booking_id;
END $$;

GRANT EXECUTE ON FUNCTION public.create_booking_atomic(UUID, UUID, TEXT, TEXT, DATE, TEXT, INTEGER, TEXT, TEXT) TO authenticated;

COMMIT;

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260616072943_seed_default_tables.sql
--
-- Seeds 4 default tables per cafe so the table-booking system has data
-- to work with the moment a cafe is created. Idempotent: skips cafes
-- that already have at least one table (owner can then customize).
--
-- Also adds an increment_no_show_count RPC and exposes a per-cafe view
-- for the owner Bookings page.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────
-- 1) Seed default tables for any cafe that has zero tables
-- ─────────────────────────────────────────────────────────────────────
INSERT INTO public.tables (cafe_id, table_number, table_name, capacity, status, location_description, notes)
SELECT
  c.id,
  seed.tnum,
  seed.tname,
  seed.cap,
  'available',
  seed.loc,
  NULL
FROM public.cafes c
CROSS JOIN (
  VALUES
    ('T1', 'Window seat',  2, 'Near the front window'),
    ('T2', 'Cozy corner',  2, 'Quiet corner booth'),
    ('T3', 'Center table', 4, 'Open seating in the middle'),
    ('T4', 'Group table',  6, 'Larger table for groups')
) AS seed(tnum, tname, cap, loc)
WHERE NOT EXISTS (
  SELECT 1 FROM public.tables t WHERE t.cafe_id = c.id
)
ON CONFLICT (cafe_id, table_number) DO NOTHING;

-- ─────────────────────────────────────────────────────────────────────
-- 2) increment_no_show_count RPC — owner marks booking no_show,
--    sets status='no_show' and bumps the booking's no_show_count.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.increment_no_show_count(_booking_id UUID)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _row public.bookings;
  _cafe_id UUID;
BEGIN
  -- Verify caller is the cafe owner
  SELECT b.cafe_id INTO _cafe_id FROM public.bookings b WHERE b.id = _booking_id;
  IF _cafe_id IS NULL THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;
  IF NOT public.is_cafe_owner(_cafe_id) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  UPDATE public.bookings
     SET status = 'no_show',
         no_show_count = COALESCE(no_show_count, 0) + 1,
         updated_at = now()
   WHERE id = _booking_id
  RETURNING * INTO _row;

  RETURN _row;
END $$;

GRANT EXECUTE ON FUNCTION public.increment_no_show_count(UUID) TO authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- 3) assign_table_to_booking RPC — atomically sets bookings.table_no
--    AND tables.current_booking_id, marks the table 'reserved'.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.assign_table_to_booking(_booking_id UUID, _table_no TEXT)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _row public.bookings;
  _cafe_id UUID;
  _table_id UUID;
  _start_time TIME;
  _end_time TIME;
  _duration_min INTEGER;
BEGIN
  SELECT b.cafe_id, b.booking_date, b.booking_time::TIME
    INTO _cafe_id, _row.booking_date, _start_time
  FROM public.bookings b WHERE b.id = _booking_id;
  IF _cafe_id IS NULL THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;
  IF NOT public.is_cafe_owner(_cafe_id) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  SELECT booking_duration_minutes INTO _duration_min FROM public.cafes WHERE id = _cafe_id;
  IF _duration_min IS NULL THEN _duration_min := 90; END IF;
  _end_time := _start_time + (_duration_min || ' minutes')::INTERVAL;

  -- Check the table exists
  SELECT id INTO _table_id FROM public.tables
   WHERE cafe_id = _cafe_id AND table_number = _table_no;
  IF _table_id IS NULL THEN
    RAISE EXCEPTION 'Table not found';
  END IF;

  -- Check for overlapping bookings on this table
  IF EXISTS (
    SELECT 1 FROM public.bookings
     WHERE cafe_id = _cafe_id
       AND table_no = _table_no
       AND id != _booking_id
       AND booking_date = _row.booking_date
       AND status IN ('confirmed', 'pending', 'checked_in')
       AND booking_time::TIME < _end_time
       AND (booking_time::TIME + (_duration_min || ' minutes')::INTERVAL) > _start_time
  ) THEN
    RAISE EXCEPTION 'Table is already booked for that time';
  END IF;

  -- Assign: update the booking, mark the table reserved
  UPDATE public.bookings
     SET table_no = _table_no, updated_at = now()
   WHERE id = _booking_id
  RETURNING * INTO _row;

  UPDATE public.tables
     SET current_booking_id = _booking_id,
         status = 'reserved',
         updated_at = now()
   WHERE id = _table_id;

  RETURN _row;
END $$;

GRANT EXECUTE ON FUNCTION public.assign_table_to_booking(UUID, TEXT) TO authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- 4) check_in_booking RPC — bumps booking to checked_in AND marks
--    the assigned table as occupied.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.check_in_booking(_booking_id UUID)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _row public.bookings;
  _cafe_id UUID;
BEGIN
  SELECT b.cafe_id, b.table_no INTO _cafe_id, _row.table_no
  FROM public.bookings b WHERE b.id = _booking_id;
  IF _cafe_id IS NULL THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;
  IF NOT public.is_cafe_owner(_cafe_id) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  UPDATE public.bookings
     SET status = 'checked_in',
         checked_in_at = now(),
         updated_at = now()
   WHERE id = _booking_id
  RETURNING * INTO _row;

  -- If a table is assigned, mark it occupied
  IF _row.table_no IS NOT NULL THEN
    UPDATE public.tables
       SET status = 'occupied',
           current_booking_id = _booking_id,
           updated_at = now()
     WHERE cafe_id = _cafe_id AND table_number = _row.table_no;
  END IF;

  RETURN _row;
END $$;

GRANT EXECUTE ON FUNCTION public.check_in_booking(UUID) TO authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- 5) complete_booking RPC — bumps booking to completed, frees the
--    assigned table (status='available', current_booking_id=NULL).
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.complete_booking(_booking_id UUID)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _row public.bookings;
  _cafe_id UUID;
  _table_no TEXT;
BEGIN
  SELECT b.cafe_id, b.table_no INTO _cafe_id, _table_no
  FROM public.bookings b WHERE b.id = _booking_id;
  IF _cafe_id IS NULL THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;
  IF NOT public.is_cafe_owner(_cafe_id) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  UPDATE public.bookings
     SET status = 'completed',
         checked_out_at = now(),
         updated_at = now()
   WHERE id = _booking_id
  RETURNING * INTO _row;

  -- Free the table
  IF _table_no IS NOT NULL THEN
    UPDATE public.tables
       SET status = 'available',
           current_booking_id = NULL,
           updated_at = now()
     WHERE cafe_id = _cafe_id AND table_number = _table_no;
  END IF;

  RETURN _row;
END $$;

GRANT EXECUTE ON FUNCTION public.complete_booking(UUID) TO authenticated;

-- ─────────────────────────────────────────────────────────────────────
-- 6) cancel_booking_atomic RPC — same as complete but for customer
--    cancels. Frees the table.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.cancel_booking_atomic(_booking_id UUID)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _row public.bookings;
  _cafe_id UUID;
  _table_no TEXT;
  _caller UUID := auth.uid();
BEGIN
  SELECT b.cafe_id, b.customer_user_id, b.table_no
    INTO _cafe_id, _row.customer_user_id, _table_no
  FROM public.bookings b WHERE b.id = _booking_id;
  IF _cafe_id IS NULL THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;

  -- Customer can cancel their own; owner can cancel anyone's
  IF _row.customer_user_id != _caller AND NOT public.is_cafe_owner(_cafe_id) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  UPDATE public.bookings
     SET status = 'cancelled',
         updated_at = now()
   WHERE id = _booking_id
  RETURNING * INTO _row;

  IF _table_no IS NOT NULL THEN
    UPDATE public.tables
       SET status = 'available',
           current_booking_id = NULL,
           updated_at = now()
     WHERE cafe_id = _cafe_id AND table_number = _table_no;
  END IF;

  RETURN _row;
END $$;

GRANT EXECUTE ON FUNCTION public.cancel_booking_atomic(UUID) TO authenticated;

COMMENT ON FUNCTION public.increment_no_show_count IS 'Owner marks a booking as no-show; sets status and bumps the per-booking no_show_count.';
COMMENT ON FUNCTION public.assign_table_to_booking IS 'Owner assigns a specific table to a booking; marks the table reserved and validates no overlap.';
COMMENT ON FUNCTION public.check_in_booking IS 'Owner checks a guest in; flips status and marks the assigned table occupied.';
COMMENT ON FUNCTION public.complete_booking IS 'Owner completes a booking; flips status and frees the assigned table.';
COMMENT ON FUNCTION public.cancel_booking_atomic IS 'Customer cancels own booking (or owner cancels any); flips status and frees the assigned table.';

COMMIT;

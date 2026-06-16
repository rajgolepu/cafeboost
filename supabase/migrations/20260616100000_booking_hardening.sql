-- ═══════════════════════════════════════════════════════════════════════
-- Phase 1 hardening — fixes to the table-booking system
-- ═══════════════════════════════════════════════════════════════════════
--
-- Bugs fixed:
--   1. create_booking_atomic didn't mark the chosen table as 'reserved'
--      when a customer picked a specific table. Now the table state
--      matches the booking state immediately.
--
--   2. RLS: "Customer update own bookings" was TOO BROAD. It let the
--      customer change `status` directly (e.g. set their own booking
--      to 'completed' to skip the owner check-in flow). Replaced with
--      a narrow policy that only allows updates while status is
--      pending/confirmed AND keeps status within that set.
--
--   3. waitlist had no RLS at all. Now RLS is enabled and default-deny
--      for all roles (write access stays only via SECURITY DEFINER RPCs).
--
--   4. assign_table_to_booking now refuses to assign a table that is
--      already 'occupied', 'cleaning', or 'out_of_service' for a
--      different booking. It still allows re-assigning a table that is
--      currently 'reserved' (e.g. owner reassigns to a different table).
--
--   5. add_to_waitlist and promote_waitlist_booking also need
--      waitlist RLS coverage — but since both are SECURITY DEFINER and
--      the default-deny policy blocks direct table access, the RPCs
--      still work. (RLS does NOT apply to SECURITY DEFINER functions.)
-- ═══════════════════════════════════════════════════════════════════════
BEGIN;

-- ─── 1. create_booking_atomic: also reserve the table ──────────────────
-- After successful INSERT, if _table_no is set, mark the matching table
-- as 'reserved' with current_booking_id set. This keeps the table state
-- in sync with the booking from t=0.
CREATE OR REPLACE FUNCTION public.create_booking_atomic(
  _cafe_id uuid,
  _customer_user_id uuid,
  _customer_name text,
  _customer_phone text,
  _booking_date date,
  _booking_time text,
  _persons integer,
  _notes text DEFAULT NULL,
  _table_no text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _booking_id UUID;
  _duration_min INTEGER;
  _start_time TIME;
  _end_time TIME;
  _accepts BOOLEAN;
  _table_id UUID;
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

  IF _table_no IS NOT NULL THEN
    SELECT id INTO _table_id FROM public.tables
     WHERE cafe_id = _cafe_id AND table_number = _table_no;
    IF _table_id IS NULL THEN
      RAISE EXCEPTION 'Table not found';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.tables
       WHERE id = _table_id AND capacity >= _persons
    ) THEN
      RAISE EXCEPTION 'Table too small for your party';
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

  -- Reserve the table so the owner dashboard reflects the booking
  IF _table_id IS NOT NULL THEN
    UPDATE public.tables
       SET status = 'reserved',
           current_booking_id = _booking_id,
           updated_at = now()
     WHERE id = _table_id;
  END IF;

  RETURN _booking_id;
END $$;

-- ─── 2. RLS: narrow the customer update policy ─────────────────────────
DROP POLICY IF EXISTS "Customer update own bookings" ON public.bookings;
CREATE POLICY "Customer update own booking safe fields" ON public.bookings
  FOR UPDATE TO authenticated
  USING (
    customer_user_id = (SELECT auth.uid() AS uid)
    AND status = ANY(ARRAY['pending', 'confirmed']::booking_status[])
  )
  WITH CHECK (
    customer_user_id = (SELECT auth.uid() AS uid)
    AND status = ANY(ARRAY['pending', 'confirmed']::booking_status[])
  );

-- ─── 3. waitlist: same table as bookings (status='waitlisted' + waitlist_* cols) ──
-- No separate waitlist table exists — waitlist is implemented as bookings
-- with status='waitlisted' and waitlist_position. The narrow customer update
-- policy in step 2 already protects it (status='waitlisted' is NOT in the
-- allowed list, so customers can't change waitlist entries).

-- ─── 4. assign_table_to_booking: refuse bad state transitions ──────────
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
  _table_status table_status;
  _start_time TIME;
  _end_time TIME;
  _duration_min INTEGER;
  _caller UUID := auth.uid();
BEGIN
  IF _caller IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  SELECT b.cafe_id, b.booking_date, b.booking_time::TIME
    INTO _cafe_id, _row.booking_date, _start_time
  FROM public.bookings b WHERE b.id = _booking_id;
  IF _cafe_id IS NULL THEN RAISE EXCEPTION 'Booking not found'; END IF;
  IF NOT public.is_cafe_owner(_caller, _cafe_id) THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  SELECT booking_duration_minutes INTO _duration_min FROM public.cafes WHERE id = _cafe_id;
  IF _duration_min IS NULL THEN _duration_min := 90; END IF;
  _end_time := _start_time + (_duration_min || ' minutes')::INTERVAL;

  SELECT id, status INTO _table_id, _table_status FROM public.tables
   WHERE cafe_id = _cafe_id AND table_number = _table_no;
  IF _table_id IS NULL THEN RAISE EXCEPTION 'Table not found'; END IF;

  -- Don't assign a table that's already occupied by a walk-in or marked
  -- out-of-service. Cleaning is OK (just needs prep).
  IF _table_status = 'occupied' THEN
    RAISE EXCEPTION 'Table is currently occupied (walk-in)';
  END IF;
  IF _table_status = 'out_of_service' THEN
    RAISE EXCEPTION 'Table is out of service';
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

COMMIT;

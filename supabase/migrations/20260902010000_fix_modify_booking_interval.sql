-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260902010000_fix_modify_booking_interval.sql
--
-- B6: modify_booking_atomic crashed on EVERY time/date change with
--     "operator does not exist: interval * interval".
--     (_min_lead / 60) * INTERVAL '1 hour' — _min_lead is an INTERVAL, so
--     interval/60 → interval, then interval * interval → type error.
--     Found by src/test/integration/product-audit.test.ts. Nobody could
--     modify a booking's time or date through any surface.
--
-- B7 (latent, same function): _new_end was only computed when time or date
--     changed, so a table-only move compared against NULL in the conflict
--     check → EXISTS(...) is never true → double-booking a table by moving
--     an existing booking onto it silently succeeded. Now start/end are
--     always resolved from the (possibly unchanged) slot.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public.modify_booking_atomic(_booking_id uuid, _new_date date DEFAULT NULL::date, _new_time text DEFAULT NULL::text, _new_persons integer DEFAULT NULL::integer, _new_table_no text DEFAULT NULL::text, _new_occasion text DEFAULT '__SENTINEL_NO_CHANGE__'::text, _new_requests text[] DEFAULT ARRAY['__SENTINEL_NO_CHANGE__'::text])
RETURNS bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  _caller UUID := auth.uid();
  _row public.bookings;
  _old_table_no TEXT;
  _cafe_id UUID;
  _duration_min INTEGER;
  _new_start TIME;
  _new_end TIME;
  _new_date_resolved DATE;
  _min_lead_min INTEGER := 30;  -- minutes (B6: was INTERVAL, broke arithmetic)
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

  -- Reject past dates (cafe-local calendar date, consistent with lead-time check)
  IF _new_date_resolved < (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE THEN
    RAISE EXCEPTION 'New date is in the past';
  END IF;

  -- Get cafe duration
  SELECT booking_duration_minutes INTO _duration_min FROM public.cafes WHERE id = _cafe_id;
  _duration_min := COALESCE(_duration_min, 90);

  -- B7: ALWAYS resolve the slot window from the (possibly unchanged) values
  -- so a table-only move still gets a real conflict check (was NULL before).
  _new_start := COALESCE(_new_time::TIME, _row.booking_time::TIME);
  _new_end := _new_start + (_duration_min || ' minutes')::INTERVAL;

  -- Minimum lead time only applies when the slot itself moves (B6 fix:
  -- integer minutes cast to interval, matching the _duration_min idiom).
  IF _new_time IS NOT NULL OR _new_date IS NOT NULL THEN
    IF _new_date_resolved = (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE
       AND _new_start::TIME < (NOW() AT TIME ZONE 'Asia/Kolkata')::TIME + (_min_lead_min || ' minutes')::INTERVAL THEN
      RAISE EXCEPTION 'New slot is too close — need at least 30 minutes lead time';
    END IF;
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
        AND (booking_time::TIME + (_duration_min || ' minutes')::INTERVAL) > _new_start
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

  -- ═══ reassign tables using captured OLD value ═══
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
END $function$;

COMMIT;

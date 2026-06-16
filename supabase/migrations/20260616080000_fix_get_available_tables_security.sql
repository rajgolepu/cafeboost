-- Fix get_available_tables_for_booking: make SECURITY DEFINER so anon/authenticated
-- can call it without needing direct SELECT on cafes/tables/bookings.
-- Without this, the customer book flow fails with "permission denied for table cafes".
-- The other 10 functions (create_booking_atomic, cancel_booking_atomic, etc.) are
-- already SECURITY DEFINER — this one was just missed.

ALTER FUNCTION public.get_available_tables_for_booking(uuid, integer, date, text)
  SECURITY DEFINER
  SET search_path = public, pg_temp;

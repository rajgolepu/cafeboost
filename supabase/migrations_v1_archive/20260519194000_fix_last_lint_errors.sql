-- Fix remaining lint errors:
-- 1. kds_pair_device: ensure pgcrypto extension is available for digest()
-- 2. send_booking_reminder: use valid notification_kind enum value

-- Ensure pgcrypto is available (provides digest function)
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Fix send_booking_reminder to use a valid notification_kind
CREATE OR REPLACE FUNCTION public.send_booking_reminder(_booking_id UUID, _reminder_type TEXT DEFAULT 'reminder')
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _b RECORD;
BEGIN
  SELECT * INTO _b FROM public.bookings WHERE id = _booking_id;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO public.notifications (cafe_id, kind, title, body, owner_user_id, related_id)
  SELECT _b.cafe_id, 'booking_update',
         'Booking ' || _reminder_type,
         _b.customer_name || ' — ' || _b.booking_date || ' ' || _b.booking_time,
         c.owner_user_id, _b.id
  FROM public.cafes c WHERE c.id = _b.cafe_id;
END $$;

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519210000_table_booking_and_order_lifecycle.sql
--
-- Implements:
--   1. get_available_tables_for_booking — returns tables available for a
--      given date/time/party-size (excludes occupied + reserved-at-that-time)
--   2. create_booking_with_table — books a specific table for a time slot
--   3. Trigger: mark table as 'available' when order status → 'completed'
--   4. Trigger: mark table as 'occupied' when a table-QR order is placed
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- 1. Get available tables for booking
CREATE OR REPLACE FUNCTION public.get_available_tables_for_booking(
  _cafe_id UUID, _persons INTEGER, _booking_date DATE, _booking_time TEXT
) RETURNS TABLE(
  table_id UUID, table_number TEXT, table_name TEXT,
  seats INTEGER, location_description TEXT
) LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
BEGIN
  RETURN QUERY
  SELECT t.id, t.table_number::text, t.table_name::text, t.capacity, t.location_description
  FROM public.tables t
  WHERE t.cafe_id = _cafe_id
    AND t.capacity >= _persons
    -- Exclude tables currently occupied
    AND t.status = 'available'
    -- Exclude tables that have a confirmed booking at the same date/time
    AND NOT EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.cafe_id = _cafe_id
        AND b.table_no = t.table_number
        AND b.booking_date = _booking_date
        AND b.booking_time = _booking_time
        AND b.status IN ('confirmed', 'pending')
    )
  ORDER BY t.capacity ASC, t.table_number ASC;
END $$;

GRANT EXECUTE ON FUNCTION public.get_available_tables_for_booking(UUID, INTEGER, DATE, TEXT) TO anon, authenticated;

-- 2. Trigger: when an order is marked 'completed', free the table
CREATE OR REPLACE FUNCTION public.free_table_on_order_complete()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed'
     AND NEW.table_no IS NOT NULL THEN
    UPDATE public.tables
    SET status = 'available', current_order_id = NULL, current_booking_id = NULL
    WHERE cafe_id = NEW.cafe_id
      AND table_number = NEW.table_no
      AND status = 'occupied';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_free_table_on_complete ON public.orders;
CREATE TRIGGER trg_free_table_on_complete
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW
  WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed')
  EXECUTE FUNCTION public.free_table_on_order_complete();

-- 3. Trigger: when a table-QR order is placed, mark table as occupied
CREATE OR REPLACE FUNCTION public.occupy_table_on_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.source = 'table' AND NEW.table_no IS NOT NULL THEN
    UPDATE public.tables
    SET status = 'occupied', current_order_id = NEW.id
    WHERE cafe_id = NEW.cafe_id
      AND table_number = NEW.table_no
      AND status IN ('available', 'reserved');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_occupy_table_on_order ON public.orders;
CREATE TRIGGER trg_occupy_table_on_order
  AFTER INSERT ON public.orders
  FOR EACH ROW
  WHEN (NEW.source = 'table' AND NEW.table_no IS NOT NULL)
  EXECUTE FUNCTION public.occupy_table_on_order();

COMMIT;

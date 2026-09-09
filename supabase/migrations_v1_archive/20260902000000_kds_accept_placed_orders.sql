-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260902000000_kds_accept_placed_orders.sql
--
-- B5: a login-less KDS tablet could never see or accept a freshly placed
-- order. kds_get_orders filtered status IN ('accepted','preparing','ready'),
-- so a cash order sat invisible until the owner accepted it in the phone
-- dashboard, and kds_act_on_order had no 'accept' action at all — the
-- "New tickets" column on the board was only ever fed accepted orders.
--
-- Now: placed orders appear under "New tickets" and the kitchen can accept
-- them from the tablet (placed → accepted, sets accepted_at). This makes
-- the KDS a complete order surface for cafes that run without the phone
-- app open, which is the product's own promise ("shows live tickets
-- without a user login").
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- 1. Board includes placed (not-yet-accepted) tickets
CREATE OR REPLACE FUNCTION public.kds_get_orders(_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE _dev RECORD; _orders JSONB; _cafe RECORD;
BEGIN
  SELECT * INTO _dev FROM public.kds_devices WHERE device_token = _token AND active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid KDS device'; END IF;
  SELECT id, name, currency, eta_presets INTO _cafe FROM public.cafes WHERE id = _dev.cafe_id;
  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.created_at), '[]'::JSONB) INTO _orders FROM (
    SELECT o.id, o.customer_name, o.table_no, o.source::TEXT, o.status::TEXT, o.payment_status::TEXT,
      o.total_amount, o.notes, o.created_at, o.accepted_at, o.preparing_at, o.ready_at,
      o.wait_eta_minutes, o.eta_updated_at,
      (SELECT jsonb_agg(jsonb_build_object('name', oi.name, 'quantity', oi.quantity, 'price', oi.price))
         FROM public.order_items oi WHERE oi.order_id = o.id) AS items
    FROM public.orders o WHERE o.cafe_id = _dev.cafe_id AND o.status IN ('placed','accepted','preparing','ready')
    ORDER BY o.created_at
  ) t;
  UPDATE public.kds_devices SET last_seen_at = now() WHERE id = _dev.id;
  RETURN jsonb_build_object('cafe', jsonb_build_object('id', _cafe.id, 'name', _cafe.name,
    'currency', _cafe.currency, 'eta_presets', _cafe.eta_presets), 'orders', _orders,
    'device', jsonb_build_object('id', _dev.id, 'label', _dev.label));
END $function$;

-- 2. Accept action: placed → accepted straight from the tablet
--    (full prior behavior preserved: last_seen_at, set_eta, prepare/ready)
CREATE OR REPLACE FUNCTION public.kds_act_on_order(_token text, _order_id uuid, _action text, _eta_minutes integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE _dev RECORD; _o RECORD; _next public.order_status;
BEGIN
  SELECT * INTO _dev FROM public.kds_devices WHERE device_token = _token AND active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid KDS device'; END IF;
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND OR _o.cafe_id <> _dev.cafe_id THEN RAISE EXCEPTION 'Order not found'; END IF;
  UPDATE public.kds_devices SET last_seen_at = now() WHERE id = _dev.id;
  IF _action = 'set_eta' THEN
    IF _eta_minutes IS NULL OR _eta_minutes < 0 OR _eta_minutes > 240 THEN RAISE EXCEPTION 'Invalid ETA'; END IF;
    UPDATE public.orders SET wait_eta_minutes = _eta_minutes, eta_updated_at = now() WHERE id = _order_id;
    RETURN jsonb_build_object('ok', true, 'eta', _eta_minutes);
  END IF;
  IF _action = 'accept' THEN
    IF _o.status != 'placed' THEN RAISE EXCEPTION 'Invalid transition'; END IF;
    UPDATE public.orders SET status = 'accepted', accepted_at = now() WHERE id = _order_id;
    RETURN jsonb_build_object('ok', true, 'status', 'accepted');
  END IF;
  _next := CASE _action WHEN 'prepare' THEN 'preparing'::public.order_status WHEN 'ready' THEN 'ready'::public.order_status ELSE NULL END;
  IF _next IS NULL THEN RAISE EXCEPTION 'Invalid action'; END IF;
  IF NOT ((_o.status = 'accepted' AND _next = 'preparing') OR (_o.status = 'preparing' AND _next = 'ready')) THEN
    RAISE EXCEPTION 'Invalid transition'; END IF;
  UPDATE public.orders SET status = _next,
    preparing_at = CASE WHEN _next = 'preparing' THEN now() ELSE preparing_at END,
    ready_at = CASE WHEN _next = 'ready' THEN now() ELSE ready_at END WHERE id = _order_id;
  RETURN jsonb_build_object('ok', true, 'status', _next);
END $function$;

COMMIT;

-- Fix: get_order_timer_status had no cafe_id scoping (PRODUCTION_READINESS_PLAN 3.3).
-- Any signed-in user could probe the timer status of ANY order across the platform.
--
-- Fix: require the caller to pass the order's cafe_id, and authorize the caller as
-- the cafe owner or an active staff member of that cafe before returning anything.

CREATE OR REPLACE FUNCTION public.get_order_timer_status(_order_id UUID, _cafe_id UUID)
RETURNS TABLE(
  elapsed_seconds INTEGER,
  expected_seconds INTEGER,
  is_running BOOLEAN,
  is_paused BOOLEAN,
  should_alert BOOLEAN
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _r RECORD;
  _elapsed INTEGER;
  _u UUID := (select auth.uid());
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  -- Scope the lookup to the supplied cafe_id so a wrong/forged cafe_id yields nothing.
  SELECT o.timer_started_at, o.timer_paused_at, o.timer_total_seconds,
         o.timer_expected_seconds, o.timer_alert_sent
  INTO _r
  FROM public.orders o
  WHERE o.id = _order_id AND o.cafe_id = _cafe_id;

  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

  -- Tenancy: only the cafe owner or active staff may read this order's timer.
  IF NOT (public.is_cafe_owner(_u, _cafe_id) OR public.is_active_cafe_staff(_u, _cafe_id)) THEN
    RAISE EXCEPTION 'Not authorised for this cafe';
  END IF;

  _elapsed := COALESCE(_r.timer_total_seconds, 0);
  IF _r.timer_started_at IS NOT NULL AND _r.timer_paused_at IS NULL THEN
    _elapsed := _elapsed + EXTRACT(EPOCH FROM (now() - _r.timer_started_at))::INT;
  END IF;

  RETURN QUERY SELECT _elapsed,
    _r.timer_expected_seconds,
    _r.timer_started_at IS NOT NULL AND _r.timer_paused_at IS NULL,
    _r.timer_paused_at IS NOT NULL,
    _r.timer_expected_seconds IS NOT NULL AND _elapsed > _r.timer_expected_seconds AND NOT _r.timer_alert_sent;
END $$;

COMMENT ON FUNCTION public.get_order_timer_status(UUID, UUID) IS
  'Purpose: Gets the current status of an order timer, scoped to the owning cafe. Security: DEFINER. Auth: caller must be cafe owner or active staff. Side effects: None.';

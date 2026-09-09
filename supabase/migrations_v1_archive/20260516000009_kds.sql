-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000008_kds
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_tables.sql
-- ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.kds_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  device_token TEXT NOT NULL UNIQUE,
  label TEXT,
  paired_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.kds_pairing_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier TEXT NOT NULL,
  cafe_id UUID REFERENCES public.cafes(id) ON DELETE CASCADE,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  success BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kds_devices_cafe_idx ON public.kds_devices(cafe_id);
CREATE INDEX IF NOT EXISTS kds_devices_token_idx ON public.kds_devices(device_token);
CREATE INDEX IF NOT EXISTS idx_kds_pairing_attempts_id_time ON public.kds_pairing_attempts(identifier, attempted_at DESC);

DROP TRIGGER IF EXISTS trg_kds_pairing_touch ON public.kds_pairing_attempts;
CREATE TRIGGER trg_kds_pairing_touch
  BEFORE UPDATE ON public.kds_pairing_attempts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ─────────────────────────────────────────────
-- Source: 02_functions.sql
-- ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.kds_pair_device(
  _code TEXT DEFAULT NULL, _pin TEXT DEFAULT NULL, _slug TEXT DEFAULT NULL,
  _label TEXT DEFAULT NULL, _identifier TEXT DEFAULT 'unknown'
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _cafe RECORD; _token TEXT; _device_id UUID; _expected_hash TEXT; _recent_attempts INTEGER;
BEGIN
  SELECT COUNT(*) INTO _recent_attempts FROM public.kds_pairing_attempts
  WHERE identifier = _identifier AND attempted_at > (now() - INTERVAL '15 minutes') AND success = false;
  IF _recent_attempts >= 5 THEN RAISE EXCEPTION 'Too many attempts. Wait 15 minutes.'; END IF;
  IF _code IS NOT NULL AND length(trim(_code)) > 0 THEN
    SELECT id, kds_pairing_code, kds_pin_hash INTO _cafe FROM public.cafes
    WHERE kds_pairing_code IS NOT NULL AND upper(kds_pairing_code) = upper(trim(_code)) LIMIT 1;
    IF NOT FOUND THEN INSERT INTO public.kds_pairing_attempts (identifier, success) VALUES (_identifier, false);
      RAISE EXCEPTION 'Invalid pairing code'; END IF;
  ELSIF _pin IS NOT NULL AND length(trim(_pin)) > 0 THEN
    IF _slug IS NULL OR length(trim(_slug)) = 0 THEN RAISE EXCEPTION 'Cafe shortcode required'; END IF;
    SELECT id, kds_pairing_code, kds_pin_hash INTO _cafe FROM public.cafes WHERE slug = lower(trim(_slug)) LIMIT 1;
    IF NOT FOUND THEN INSERT INTO public.kds_pairing_attempts (identifier, success) VALUES (_identifier, false);
      RAISE EXCEPTION 'Cafe not found'; END IF;
    IF _cafe.kds_pin_hash IS NULL THEN RAISE EXCEPTION 'KDS PIN not configured'; END IF;
    _expected_hash := encode(extensions.digest(_cafe.id::TEXT || ':' || trim(_pin), 'sha256'), 'hex');
    IF _expected_hash <> _cafe.kds_pin_hash THEN
      INSERT INTO public.kds_pairing_attempts (identifier, cafe_id, success) VALUES (_identifier, _cafe.id, false);
      RAISE EXCEPTION 'Invalid PIN'; END IF;
  ELSE RAISE EXCEPTION 'Provide a pairing code or PIN'; END IF;
  _token := encode(extensions.gen_random_bytes(24), 'hex');
  INSERT INTO public.kds_devices (cafe_id, device_token, label, last_seen_at)
  VALUES (_cafe.id, _token, NULLIF(trim(_label),''), now()) RETURNING id INTO _device_id;
  INSERT INTO public.kds_pairing_attempts (identifier, cafe_id, success) VALUES (_identifier, _cafe.id, true);
  IF _code IS NOT NULL AND length(trim(_code)) > 0 THEN
    UPDATE public.cafes SET kds_pairing_code = NULL, kds_pairing_code_set_at = NULL WHERE id = _cafe.id; END IF;
  RETURN jsonb_build_object('device_id', _device_id, 'token', _token);
END $$;

COMMENT ON FUNCTION public.kds_pair_device(TEXT, TEXT, TEXT, TEXT, TEXT) IS 'Pairs a new KDS device using either a one-time code or cafe slug + PIN.';

CREATE OR REPLACE FUNCTION public.kds_get_orders(_token TEXT)
RETURNS JSONB LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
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
    FROM public.orders o WHERE o.cafe_id = _dev.cafe_id AND o.status IN ('accepted','preparing','ready')
    ORDER BY o.created_at
  ) t;
  UPDATE public.kds_devices SET last_seen_at = now() WHERE id = _dev.id;
  RETURN jsonb_build_object('cafe', jsonb_build_object('id', _cafe.id, 'name', _cafe.name,
    'currency', _cafe.currency, 'eta_presets', _cafe.eta_presets), 'orders', _orders,
    'device', jsonb_build_object('id', _dev.id, 'label', _dev.label));
END $$;

COMMENT ON FUNCTION public.kds_get_orders(TEXT) IS 'Returns active orders for a paired KDS device. Uses token-based auth for KDS anon auth model.';

CREATE OR REPLACE FUNCTION public.kds_act_on_order(_token TEXT, _order_id UUID, _action TEXT, _eta_minutes INTEGER DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  _next := CASE _action WHEN 'prepare' THEN 'preparing'::public.order_status WHEN 'ready' THEN 'ready'::public.order_status ELSE NULL END;
  IF _next IS NULL THEN RAISE EXCEPTION 'Invalid action'; END IF;
  IF NOT ((_o.status = 'accepted' AND _next = 'preparing') OR (_o.status = 'preparing' AND _next = 'ready')) THEN
    RAISE EXCEPTION 'Invalid transition'; END IF;
  UPDATE public.orders SET status = _next,
    preparing_at = CASE WHEN _next = 'preparing' THEN now() ELSE preparing_at END,
    ready_at = CASE WHEN _next = 'ready' THEN now() ELSE ready_at END WHERE id = _order_id;
  RETURN jsonb_build_object('ok', true, 'status', _next);
END $$;

COMMENT ON FUNCTION public.kds_act_on_order(TEXT, UUID, TEXT, INTEGER) IS 'Updates order status or ETA from a KDS device. Uses token-based auth for KDS anon auth model.';

CREATE OR REPLACE FUNCTION public.kds_set_credentials(_cafe_id UUID, _new_code TEXT, _new_pin TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_cafe_owner((select auth.uid()), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.cafes SET kds_pairing_code = NULLIF(trim(_new_code),''),
    kds_pin_hash = CASE WHEN _new_pin IS NULL OR length(trim(_new_pin)) = 0 THEN kds_pin_hash
      ELSE encode(extensions.digest(_cafe_id::TEXT || ':' || trim(_new_pin), 'sha256'), 'hex') END,
    kds_pairing_code_set_at = CASE WHEN NULLIF(trim(_new_code),'') IS NULL THEN kds_pairing_code_set_at ELSE now() END
  WHERE id = _cafe_id;
  RETURN jsonb_build_object('ok', true);
END $$;

COMMENT ON FUNCTION public.kds_set_credentials(UUID, TEXT, TEXT) IS 'Updates KDS pairing code and PIN for a cafe. Requires cafe owner privileges.';


-- ─────────────────────────────────────────────
-- Source: 03_policies.sql
-- ─────────────────────────────────────────────

ALTER TABLE public.kds_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kds_pairing_attempts ENABLE ROW LEVEL SECURITY;

CREATE POLICY kds_devices_owner_all ON public.kds_devices FOR ALL USING (public.is_cafe_owner((select auth.uid()), cafe_id));

CREATE POLICY kds_attempts_deny ON public.kds_pairing_attempts FOR ALL USING (false);

COMMENT ON POLICY kds_devices_owner_all ON public.kds_devices IS 'Allows cafe owners full access to their KDS devices.';
COMMENT ON POLICY kds_attempts_deny ON public.kds_pairing_attempts IS 'Denies all access to KDS pairing attempts.';


COMMIT;

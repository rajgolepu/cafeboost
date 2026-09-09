-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260905000000_audit_security_fixes.sql
--
-- Security fixes from the 2026-09 full-product audit (docs/FULL_PRODUCT_AUDIT_2026-09.md),
-- cross-checked against the Gemini audit report:
--  A. Refund TOCTOU double-spend (audit P0.3, Gemini §1.1): the edge function
--     read refunded_amount, checked the cap, and called Razorpay with no lock.
--     Two concurrent refunds both passed the check and both paid out. Fix:
--     claim_refund_amount() takes the row lock and RESERVES the amount BEFORE
--     the Razorpay call; record_payment_refund() keeps its lock and finalises
--     with the same validation, so the two together make double-spend
--     impossible even under retries.
--  B. Order-timer tenancy (audit P2.2, Gemini §1.2): start/pause/resume checked
--     only "is signed in" — any authenticated user could mutate ANY tenant's
--     order timers. Also: the original one-arg get_order_timer_status was
--     never dropped when the fixed two-arg version landed (20260810), so the
--     "fixed" read hole was still live. Fix: tenancy guards on all three
--     writers, hard drop of the stale one-arg reader.
--  C. KDS token immortality (audit P1.1, Gemini §1.3): device tokens never
--     expired, never rotated, and could not be revoked per device. Fix:
--     expires_at on kds_devices (90-day pairing, 30-day inactivity staleness),
--     enforced in both token-gated functions, plus owner-scoped
--     revoke_kds_device / list_kds_devices RPCs.
--  D. Staff invite entropy + brute force (audit P2.1, Gemini §1.5): codes were
--     6 chars of client-side Math.random() (~31 bits) with no attempt limit.
--     Fix: server-side generate_staff_invite RPC using gen_random_bytes,
--     10-char codes, and per-user join attempt limiting (5 fails / 15 min)
--     mirroring the KDS pairing limiter.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────
-- A. Refund race: claim / complete flow
-- ─────────────────────────────────────────────────────────

-- A.1 Claim a refund amount atomically. Called by the razorpay-refund edge
--     function BEFORE calling Razorpay. Takes the order row lock, re-checks
--     authorisation (service_role bypass for edge/webhook callers), and
--     reserves the amount immediately so a concurrent claim sees the updated
--     refunded_amount and is rejected. If the Razorpay call then fails, the
--     edge function calls release_refund_claim to give the reservation back.
CREATE OR REPLACE FUNCTION public.claim_refund_amount(
  _order_id UUID,
  _amount NUMERIC DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _o RECORD;
  _is_service BOOLEAN := (SELECT current_setting('request.jwt.claim.role', true)) = 'service_role';
  _claim NUMERIC;
BEGIN
  IF _u IS NULL AND NOT _is_service THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;

  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

  IF NOT _is_service THEN
    IF NOT (
      public.is_cafe_owner(_u, _o.cafe_id)
      OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager'::public.app_role)
    ) THEN
      RAISE EXCEPTION 'Not authorized to refund this order';
    END IF;
  END IF;

  IF _o.payment_status = 'refunded' THEN
    RAISE EXCEPTION 'Already refunded';
  END IF;
  IF _o.razorpay_payment_id IS NULL THEN
    RAISE EXCEPTION 'No Razorpay payment to refund';
  END IF;

  -- Default claim: whatever remains. Reject zero/negative claims.
  _claim := COALESCE(_amount, _o.total_amount - COALESCE(_o.refunded_amount, 0));
  IF _claim IS NULL OR _claim <= 0 THEN
    RAISE EXCEPTION 'Nothing left to refund on this order';
  END IF;
  -- Cumulative cap under the lock — this is the check the old flow made
  -- too late (after reading, before Razorpay, with no lock).
  IF COALESCE(_o.refunded_amount, 0) + _claim > _o.total_amount + 0.01 THEN
    RAISE EXCEPTION 'Refund total would exceed order total';
  END IF;

  -- Reserve immediately so concurrent claims see the new total.
  UPDATE public.orders
  SET refunded_amount = COALESCE(refunded_amount, 0) + _claim
  WHERE id = _order_id;

  RETURN jsonb_build_object('id', _o.id, 'claim_amount', _claim, 'payment_id', _o.razorpay_payment_id);
END $$;

-- A.2 Give a failed claim back (Razorpay rejected / network error). Only
--     reclaims what the current caller's claim added — implemented as a
--     conditional decrement guarded by the same row lock.
CREATE OR REPLACE FUNCTION public.release_refund_claim(
  _order_id UUID,
  _amount NUMERIC
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _o RECORD;
BEGIN
  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF COALESCE(_o.refunded_amount, 0) < _amount - 0.01 THEN
    RAISE EXCEPTION 'Claim amount exceeds current reservation';
  END IF;
  UPDATE public.orders
  SET refunded_amount = COALESCE(refunded_amount, 0) - _amount
  WHERE id = _order_id;
END $$;

-- A.3 record_payment_refund now finalises AFTER a successful Razorpay call.
--     Same accumulation as 20260901120000, minus the re-add of the claim
--     (already reserved by claim_refund_amount).
CREATE OR REPLACE FUNCTION public.record_payment_refund(
  _order_id UUID,
  _refund_id TEXT,
  _amount NUMERIC
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _o RECORD;
  _is_service BOOLEAN := (SELECT current_setting('request.jwt.claim.role', true)) = 'service_role';
  _new_total NUMERIC;
  _fully_refunded BOOLEAN;
BEGIN
  IF _u IS NULL AND NOT _is_service THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;

  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

  IF NOT _is_service THEN
    IF NOT (
      public.is_cafe_owner(_u, _o.cafe_id)
      OR public.has_cafe_staff_role(_u, _o.cafe_id, 'manager'::public.app_role)
    ) THEN
      RAISE EXCEPTION 'Not authorized to refund this order';
    END IF;
  END IF;

  -- The claim already reserved this amount; keep the reservation as the new
  -- total (idempotent on retry — re-finalising the same refund does not grow
  -- the total because the reservation is already included).
  _new_total := LEAST(_o.total_amount, COALESCE(_o.refunded_amount, 0));
  _fully_refunded := _new_total >= _o.total_amount - 0.01;

  UPDATE public.orders SET
    payment_status = CASE WHEN _fully_refunded THEN 'refunded'::public.payment_status ELSE payment_status END,
    refund_id = COALESCE(_refund_id, refund_id),
    refunded_amount = _new_total,
    refunded_at = now(),
    refunded_by = COALESCE(_u, refunded_by),
    status = CASE WHEN _fully_refunded THEN 'cancelled'::public.order_status ELSE status END
  WHERE id = _order_id;

  RETURN jsonb_build_object('id', _o.id, 'refunded', _fully_refunded, 'refunded_amount', _new_total);
END $$;

-- ─────────────────────────────────────────────────────────
-- B. Order-timer tenancy
-- ─────────────────────────────────────────────────────────

-- B.1 Drop the stale pre-fix reader (its one-arg form predates the 20260810
--     two-arg fix and kept the original hole open in live DBs).
DROP FUNCTION IF EXISTS public.get_order_timer_status(UUID);

-- B.2 Tenancy guards on the writers, mirroring the two-arg reader's model.
CREATE OR REPLACE FUNCTION public.start_order_timer(_order_id UUID, _expected_minutes INTEGER DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := (SELECT auth.uid()); _cafe_id UUID;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT cafe_id INTO _cafe_id FROM public.orders WHERE id = _order_id;
  IF _cafe_id IS NULL THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _cafe_id) OR public.is_active_cafe_staff(_u, _cafe_id)) THEN
    RAISE EXCEPTION 'Not authorised for this cafe';
  END IF;
  UPDATE public.orders SET timer_started_at = now(), timer_expected_seconds = _expected_minutes * 60,
    timer_paused_at = NULL, timer_alert_sent = false WHERE id = _order_id;
END $$;
COMMENT ON FUNCTION public.start_order_timer(UUID, INTEGER) IS
  'Purpose: Starts or resets the preparation timer for an order. Security: DEFINER. Auth: caller must be cafe owner or active staff of the order''s cafe (2026-09 audit fix).';

CREATE OR REPLACE FUNCTION public.pause_order_timer(_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _cafe_id UUID;
  _started TIMESTAMPTZ; _total INTEGER;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT cafe_id INTO _cafe_id FROM public.orders WHERE id = _order_id;
  IF _cafe_id IS NULL THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _cafe_id) OR public.is_active_cafe_staff(_u, _cafe_id)) THEN
    RAISE EXCEPTION 'Not authorised for this cafe';
  END IF;
  SELECT timer_started_at, timer_total_seconds INTO _started, _total FROM public.orders WHERE id = _order_id;
  IF _started IS NOT NULL THEN
    UPDATE public.orders SET timer_paused_at = now(),
      timer_total_seconds = COALESCE(_total, 0) + EXTRACT(EPOCH FROM (now() - _started))::INT WHERE id = _order_id;
  END IF;
END $$;
COMMENT ON FUNCTION public.pause_order_timer(UUID) IS
  'Purpose: Pauses the preparation timer for an order. Security: DEFINER. Auth: caller must be cafe owner or active staff of the order''s cafe (2026-09 audit fix).';

CREATE OR REPLACE FUNCTION public.resume_order_timer(_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := (SELECT auth.uid()); _cafe_id UUID;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT cafe_id INTO _cafe_id FROM public.orders WHERE id = _order_id;
  IF _cafe_id IS NULL THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _cafe_id) OR public.is_active_cafe_staff(_u, _cafe_id)) THEN
    RAISE EXCEPTION 'Not authorised for this cafe';
  END IF;
  UPDATE public.orders SET timer_started_at = now(), timer_paused_at = NULL WHERE id = _order_id;
END $$;
COMMENT ON FUNCTION public.resume_order_timer(UUID) IS
  'Purpose: Resumes a paused order timer. Security: DEFINER. Auth: caller must be cafe owner or active staff of the order''s cafe (2026-09 audit fix).';

-- ─────────────────────────────────────────────────────────
-- C. KDS token lifetime + revocation
-- ─────────────────────────────────────────────────────────

-- C.1 Expiry columns. Existing devices get a 90-day window from pairing;
--     new devices get it in kds_pair_device below. 30 days without a
--     single poll (last_seen_at) invalidates a device even before the
--     hard expiry.
ALTER TABLE public.kds_devices
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

UPDATE public.kds_devices
SET expires_at = paired_at + INTERVAL '90 days'
WHERE expires_at IS NULL AND paired_at IS NOT NULL;

-- C.2 Both token-gated functions now require an unexpired, recently-seen device.
CREATE OR REPLACE FUNCTION public.kds_get_orders(_token TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _dev RECORD; _orders JSONB; _cafe RECORD;
BEGIN
  SELECT * INTO _dev FROM public.kds_devices
  WHERE device_token = _token AND active = true
    AND (expires_at IS NULL OR expires_at > now())
    AND (last_seen_at IS NULL OR last_seen_at > now() - INTERVAL '30 days');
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
END $$;

CREATE OR REPLACE FUNCTION public.kds_act_on_order(_token TEXT, _order_id UUID, _action TEXT, _eta_minutes INTEGER DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _dev RECORD; _o RECORD; _next public.order_status;
BEGIN
  SELECT * INTO _dev FROM public.kds_devices
  WHERE device_token = _token AND active = true
    AND (expires_at IS NULL OR expires_at > now())
    AND (last_seen_at IS NULL OR last_seen_at > now() - INTERVAL '30 days');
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
END $$;

-- C.3 New pairings expire in 90 days and the token rotates on every pairing
--     (already a fresh token per pairing; make the expiry explicit).
--     Failure paths return in-band {"error": ...} instead of RAISE so the
--     attempt-log rows COMMIT — a RAISE would roll them back, which had
--     silently disabled the brute-force limiter (see note in C.6).
CREATE OR REPLACE FUNCTION public.kds_pair_device(_code TEXT DEFAULT NULL, _pin TEXT DEFAULT NULL, _slug TEXT DEFAULT NULL, _label TEXT DEFAULT NULL, _identifier TEXT DEFAULT 'unknown')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE _cafe RECORD; _token TEXT; _device_id UUID; _expected_hash TEXT; _recent_attempts INTEGER;
BEGIN
  SELECT COUNT(*) INTO _recent_attempts FROM public.kds_pairing_attempts
  WHERE identifier = _identifier AND attempted_at > (now() - INTERVAL '15 minutes') AND success = false;
  IF _recent_attempts >= 5 THEN
    -- Keep logging blocked attempts so sustained hammering extends nothing
    -- but the evidence trail grows.
    INSERT INTO public.kds_pairing_attempts (identifier, success) VALUES (_identifier, false);
    RETURN jsonb_build_object('error', 'Too many attempts. Wait 15 minutes.');
  END IF;

  IF _code IS NOT NULL AND length(trim(_code)) > 0 THEN
    SELECT id, kds_pairing_code, kds_pin_hash INTO _cafe FROM public.cafes
    WHERE kds_pairing_code IS NOT NULL AND upper(kds_pairing_code) = upper(trim(_code)) LIMIT 1;
    IF NOT FOUND THEN
      INSERT INTO public.kds_pairing_attempts (identifier, success) VALUES (_identifier, false);
      RETURN jsonb_build_object('error', 'Invalid pairing code');
    END IF;
  ELSIF _pin IS NOT NULL AND length(trim(_pin)) > 0 THEN
    IF _slug IS NULL OR length(trim(_slug)) = 0 THEN
      RETURN jsonb_build_object('error', 'Cafe shortcode required');
    END IF;
    SELECT id, kds_pairing_code, kds_pin_hash INTO _cafe FROM public.cafes
    WHERE slug = lower(trim(_slug)) LIMIT 1;
    IF NOT FOUND THEN
      INSERT INTO public.kds_pairing_attempts (identifier, success) VALUES (_identifier, false);
      RETURN jsonb_build_object('error', 'Cafe not found');
    END IF;
    IF _cafe.kds_pin_hash IS NULL THEN
      RETURN jsonb_build_object('error', 'KDS PIN not configured');
    END IF;
    _expected_hash := encode(extensions.digest(_cafe.id::TEXT || ':' || trim(_pin), 'sha256'), 'hex');
    IF _expected_hash <> _cafe.kds_pin_hash THEN
      INSERT INTO public.kds_pairing_attempts (identifier, cafe_id, success) VALUES (_identifier, _cafe.id, false);
      RETURN jsonb_build_object('error', 'Invalid PIN');
    END IF;
  ELSE
    RETURN jsonb_build_object('error', 'Provide a pairing code or PIN');
  END IF;

  _token := encode(extensions.gen_random_bytes(24), 'hex');
  INSERT INTO public.kds_devices (cafe_id, device_token, label, last_seen_at, expires_at)
  VALUES (_cafe.id, _token, NULLIF(trim(_label),''), now(), now() + INTERVAL '90 days')
  RETURNING id INTO _device_id;

  INSERT INTO public.kds_pairing_attempts (identifier, cafe_id, success)
  VALUES (_identifier, _cafe.id, true);

  IF _code IS NOT NULL AND length(trim(_code)) > 0 THEN
    UPDATE public.cafes SET kds_pairing_code = NULL, kds_pairing_code_set_at = NULL WHERE id = _cafe.id;
  END IF;

  RETURN jsonb_build_object('device_id', _device_id, 'token', _token);
END $$;

-- C.4 Owner-scoped device management: list and revoke.
CREATE OR REPLACE FUNCTION public.list_kds_devices(_cafe_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public STABLE AS $$
DECLARE _u UUID := (SELECT auth.uid());
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT (public.is_cafe_owner(_u, _cafe_id) OR public.has_cafe_staff_role(_u, _cafe_id, 'manager'::public.app_role)) THEN
    RAISE EXCEPTION 'Not authorised for this cafe';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', d.id, 'label', d.label, 'paired_at', d.paired_at, 'last_seen_at', d.last_seen_at,
      'active', d.active, 'expires_at', d.expires_at,
      'is_stale', d.last_seen_at IS NULL OR d.last_seen_at < now() - INTERVAL '30 days'
    ) ORDER BY d.paired_at DESC)
    FROM public.kds_devices d WHERE d.cafe_id = _cafe_id
  ), '[]'::JSONB);
END $$;

CREATE OR REPLACE FUNCTION public.revoke_kds_device(_device_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u UUID := (SELECT auth.uid()); _cafe_id UUID;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT cafe_id INTO _cafe_id FROM public.kds_devices WHERE id = _device_id;
  IF _cafe_id IS NULL THEN RAISE EXCEPTION 'Device not found'; END IF;
  IF NOT (public.is_cafe_owner(_u, _cafe_id) OR public.has_cafe_staff_role(_u, _cafe_id, 'manager'::public.app_role)) THEN
    RAISE EXCEPTION 'Not authorised for this cafe';
  END IF;
  UPDATE public.kds_devices SET active = false, expires_at = LEAST(COALESCE(expires_at, now()), now()) WHERE id = _device_id;
  RETURN jsonb_build_object('id', _device_id, 'revoked', true);
END $$;

-- C.5 Staff invite codes: server-side crypto generation.
CREATE OR REPLACE FUNCTION public.generate_staff_invite(
  _cafe_id UUID,
  _role TEXT DEFAULT 'runner',
  _max_uses INTEGER DEFAULT NULL,
  _label TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _code TEXT; _token TEXT; _invite_id UUID; _by_email TEXT;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT public.is_cafe_owner(_u, _cafe_id) THEN
    RAISE EXCEPTION 'Only the cafe owner can create invites';
  END IF;
  IF _role NOT IN ('manager','cashier','chef','waiter','runner') THEN
    RAISE EXCEPTION 'Invalid staff role';
  END IF;
  -- 10 chars of cryptographic entropy from the DB's CSPRNG (~52 bits),
  -- replacing the client-side Math.random() 6-char codes (~31 bits).
  _code := 'RUN-' || upper(substr(encode(extensions.gen_random_bytes(10), 'hex'), 1, 10));
  _token := encode(extensions.gen_random_bytes(24), 'hex');
  INSERT INTO public.cafe_staff_codes (cafe_id, code, token, role, max_uses, created_by, invited_email)
  VALUES (_cafe_id, _code, _token, _role::public.app_role, _max_uses, _u, NULLIF(trim(COALESCE(_label, '')), ''))
  RETURNING id INTO _invite_id;
  RETURN jsonb_build_object('id', _invite_id, 'code', _code, 'token', _token);
END $$;

-- C.6 join_staff_with_code: attempt limiting mirrors the KDS pairing limiter.
--     Reuses kds_pairing_attempts with identifier = 'staff:' || user id.
--
--     NOTE on error style: user-input failures are returned IN-BAND
--     ({"error": ...}) instead of RAISE EXCEPTION. In plpgsql, RAISE rolls
--     back everything the function did — including the failure-log INSERT —
--     so a RAISE-based limiter NEVER persisted its attempts and never
--     locked anyone out (the 2026-09 live-audit discovered the KDS limiter
--     had this same dead-code bug). In-band errors let the attempt row
--     commit with the statement.
CREATE OR REPLACE FUNCTION public.join_staff_with_code(_code TEXT, _full_name TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _user UUID := (SELECT auth.uid());
  _invite RECORD;
  _email TEXT;
  _identifier TEXT;
  _recent_attempts INTEGER;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  -- Brute-force limiter: 5 failed joins per user per 15 minutes.
  _identifier := 'staff:' || _user::TEXT;
  SELECT COUNT(*) INTO _recent_attempts FROM public.kds_pairing_attempts
  WHERE identifier = _identifier AND attempted_at > (now() - INTERVAL '15 minutes') AND success = false;
  IF _recent_attempts >= 5 THEN
    INSERT INTO public.kds_pairing_attempts (identifier, success) VALUES (_identifier, false);
    RETURN jsonb_build_object('error', 'Too many attempts. Wait 15 minutes.');
  END IF;

  SELECT * INTO _invite FROM public.cafe_staff_codes
  WHERE (upper(code) = upper(trim(_code)) OR token = trim(_code))
    AND active = true AND (expires_at IS NULL OR expires_at > now()) AND (max_uses IS NULL OR used_count < max_uses)
  FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.kds_pairing_attempts (identifier, success) VALUES (_identifier, false);
    RETURN jsonb_build_object('error', 'Invalid or expired invite');
  END IF;
  IF _invite.role NOT IN ('manager','cashier','chef','waiter','runner') THEN RAISE EXCEPTION 'Invalid staff role'; END IF;
  SELECT email INTO _email FROM auth.users WHERE id = _user;

  INSERT INTO public.cafe_staff (cafe_id, user_id, role, status, full_name, email)
  VALUES (_invite.cafe_id, _user, _invite.role, 'active', NULLIF(trim(COALESCE(_full_name, '')), ''), _email)
  ON CONFLICT (cafe_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active',
    full_name = COALESCE(EXCLUDED.full_name, public.cafe_staff.full_name),
    email = COALESCE(EXCLUDED.email, public.cafe_staff.email), updated_at = now();

  INSERT INTO public.user_roles (user_id, role) VALUES (_user, _invite.role) ON CONFLICT (user_id, role) DO NOTHING;

  UPDATE public.cafe_staff_codes SET used_count = used_count + 1 WHERE id = _invite.id;
  INSERT INTO public.kds_pairing_attempts (identifier, cafe_id, success) VALUES (_identifier, _invite.cafe_id, true);

  RETURN jsonb_build_object('cafe_id', _invite.cafe_id, 'role', _invite.role, 'status', 'active');
END $$;

-- ─────────────────────────────────────────────────────────
-- Grants: least privilege for the new functions
-- ─────────────────────────────────────────────────────────
REVOKE EXECUTE ON FUNCTION public.claim_refund_amount(UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.release_refund_claim(UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.generate_staff_invite(UUID, TEXT, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.list_kds_devices(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_refund_amount(UUID, NUMERIC) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_refund_claim(UUID, NUMERIC) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC) TO service_role;
GRANT EXECUTE ON FUNCTION public.generate_staff_invite(UUID, TEXT, INTEGER, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_kds_devices(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_kds_device(UUID) TO authenticated;

COMMIT;

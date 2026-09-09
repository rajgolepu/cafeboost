-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260905040000_phone_otp_only_auth.sql
--
-- Customer auth is now PHONE-OTP ONLY (email/password auth removed from
-- the customer UI — owners/staff keep their email auth at /for-cafes/auth).
--
-- Rate-limit change requested by the owner (2026-09-05): faster sends.
--   OLD: 1 send / 60s per phone, 3 successes / 15 min per phone,
--        8 requests / hour per device fingerprint
--   NEW: 5 sends / 60s per phone (no separate 15-min window),
--        30 requests / hour per device fingerprint
-- The 60s send-log slice both limits share is still the abuse ceiling:
-- 5/minute = 300/hour/phone max, and the hourly fingerprint cap stays.
--
-- Only otp_create_request changes; the tables, the other RPCs, the guard,
-- and the crash-safe grant shape (see 20260905020000 header for why a
-- REVOKE-only function would segfault the cluster) are untouched.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public.otp_create_request(_phone TEXT, _identifier TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  _b    BYTEA;
  _raw  BIGINT;
  _code TEXT;
  _salt TEXT;
  _hash TEXT;
  _n    INT;
  _id   UUID;
BEGIN
  IF NOT public.otp_service_only() THEN
    RETURN jsonb_build_object('error', 'Not available from this client');
  END IF;

  IF _phone !~ '^\+[1-9][0-9]{7,14}$' THEN
    RETURN jsonb_build_object('error', 'Invalid phone number');
  END IF;

  -- Opportunistic housekeeping: both tables are tiny; a day of history is
  -- plenty for the rate limits and any manual abuse review.
  DELETE FROM public.otp_requests WHERE created_at < now() - INTERVAL '1 day';
  DELETE FROM public.otp_send_log WHERE created_at < now() - INTERVAL '1 day';

  -- Rate limits (checked BEFORE the attempt is logged — a denied request
  -- does NOT extend its own cooldown, mirroring kds_pair_device).
  -- Phone: 5 sends / rolling 60s.
  SELECT count(*) INTO _n FROM public.otp_send_log
    WHERE phone = _phone AND created_at > now() - INTERVAL '60 seconds';
  IF _n >= 5 THEN
    RETURN jsonb_build_object('error', 'Too many codes requested. Please wait a minute.');
  END IF;

  IF _identifier IS NOT NULL THEN
    -- Fingerprint: 30 requests / rolling hour.
    SELECT count(*) INTO _n FROM public.otp_send_log
      WHERE identifier = _identifier AND created_at > now() - INTERVAL '1 hour';
    IF _n >= 30 THEN
      RETURN jsonb_build_object('error', 'Too many code requests from this device.');
    END IF;
  END IF;

  -- 6-digit CSPRNG code, rejection-sampled so the modulo is unbiased
  -- (2^32 is not a multiple of 10^6; accept only values < 4290000000).
  LOOP
    _b   := extensions.gen_random_bytes(4);
    _raw := (get_byte(_b, 0)::BIGINT << 24) | (get_byte(_b, 1)::BIGINT << 16)
          | (get_byte(_b, 2)::BIGINT << 8)  |  get_byte(_b, 3)::BIGINT;
    EXIT WHEN _raw < 4290000000;
  END LOOP;
  _code := lpad((_raw % 1000000)::TEXT, 6, '0');

  _salt := encode(extensions.gen_random_bytes(16), 'hex');
  _hash := encode(extensions.digest(_salt || ':' || _code, 'sha256'), 'hex');

  -- A fresh code supersedes any older unconsumed one for this phone.
  UPDATE public.otp_requests SET consumed_at = now()
    WHERE phone = _phone AND consumed_at IS NULL;

  INSERT INTO public.otp_requests (phone, code_hash, salt, expires_at)
    VALUES (_phone, _hash, _salt, now() + INTERVAL '5 minutes')
    RETURNING id INTO _id;

  -- Log the attempt up-front (success=false); the edge function flips it
  -- via otp_mark_send_success once the SMS provider accepts the message.
  INSERT INTO public.otp_send_log (phone, identifier) VALUES (_phone, _identifier)
    RETURNING id INTO _n;

  RETURN jsonb_build_object('ok', true, 'request_id', _id, 'log_id', _n,
                            'code', _code, 'expires_in', 300);
END $$;

COMMENT ON FUNCTION public.otp_create_request(TEXT, TEXT) IS
  'Purpose: Rate-limited issuance of a single-use 6-digit phone OTP. Returns the RAW code in-band to the service-role caller (edge function) which relays it by SMS; only the salted hash is persisted.
   Limits (2026-09-05, phone-only auth): 5 sends / 60s per phone, 30 requests / hour per device fingerprint. In-band errors, never RAISE.
   Security: DEFINER, search_path pinned to public,extensions. Service-role-only via the otp_service_only() IN-BODY guard (an ACL revoke would segfault the bundled Postgres build when anon hits it via PostgREST — see migration 20260905030000).';

-- Grant shape is unchanged by the rewrite (CREATE OR REPLACE preserves
-- proacl), but re-asserting is cheap and self-documenting.
REVOKE EXECUTE ON FUNCTION public.otp_create_request(TEXT, TEXT) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.otp_create_request(TEXT, TEXT) TO anon, authenticated, service_role;

COMMIT;

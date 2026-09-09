-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260905020000_phone_otp_login.sql
--
-- Phone-OTP login (audit P0.5 — customer "sign in with mobile"):
--   Why custom: production SMS gateway is undecided (Twilio vs MSG91, plus
--   India DLT paperwork), and local gotrue only supports four SMS providers
--   (Twilio/MessageBird/Vonage/Textlocal) — none is MSG91 or the
--   android-sms-gateway dev rig. So we own the OTP lifecycle end-to-end:
--
--     otp-send edge fn → otp_create_request() → 6-digit CSPRNG code,
--         hashed (sha256(salt || ':' || code)) with 5-min expiry, stored
--         here; raw code returned ONLY in-band to the service-role
--         caller, which relays it via a swappable sender adapter
--         (console dev / android-sms-gateway LAN or cloud / future
--         MSG91|Twilio).
--     otp-verify edge fn → otp_verify_request() → attempts + consume,
--         then bootstraps the auth session via admin generateLink(magiclink)
--         on a deterministic synthetic email <digits>@otp.cafeboost.app
--         (generateLink never sends email; we deliver the code by SMS).
--
--   Failure paths return in-band {"error": ...} — NEVER RAISE — so the
--   otp_send_log rate-limit evidence always commits (same plpgsql gotcha
--   that had silently disabled the KDS brute-force limiter; see
--   20260905000000_audit_security_fixes.sql C.3/C.6).
--
--   KNOWN BUILD QUIRK (P0, affects ALL revoked functions — see
--   20260905030000_function_acl_crash_safety.sql): the bundled Postgres
--   17.6 aarch64 build SEGFAULTS the cluster when a role with NO entry in
--   a function's proacl executes it. PostgREST exposes /rest/v1/rpc/* to
--   anon, so REVOKE-only "protection" is a one-request DB-crash DoS.
--   Crash-safe pattern (same as kds_pair_device): GRANT EXECUTE to
--   anon/authenticated + an in-body service-role guard. The OTP functions
--   here are minted with that pattern from the start; the companion
--   migration retrofits the pre-existing revoked functions.
--
--   Known limitation (documented, v1): a customer who signed up by EMAIL
--   and typed the same phone in their profile gets a second, phone-only
--   account on first phone login (the synthetic email can't match their
--   real one). Deterministic per number, so it is stable from then on.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────
-- 1. Storage
-- ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.otp_requests (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone       TEXT        NOT NULL,              -- E.164, e.g. +919876543210
  code_hash   TEXT        NOT NULL,              -- sha256(salt || ':' || code), hex
  salt        TEXT        NOT NULL,              -- 16 random bytes, hex (per request)
  expires_at  TIMESTAMPTZ NOT NULL,
  attempts    INT         NOT NULL DEFAULT 0,    -- wrong-code submissions so far
  consumed_at TIMESTAMPTZ,                       -- set = single-use (or invalidated/superseded)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.otp_requests IS
  'Issued phone-OTP codes, stored ONLY as salted sha256 hashes. RLS on, zero policies: only service_role (edge functions) can touch it. Purged after 1 day by otp_create_request housekeeping.';

CREATE INDEX IF NOT EXISTS idx_otp_requests_phone_active
  ON public.otp_requests (phone, created_at DESC)
  WHERE consumed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_otp_requests_created_at
  ON public.otp_requests (created_at);

CREATE TABLE IF NOT EXISTS public.otp_send_log (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phone       TEXT        NOT NULL,
  identifier  TEXT,                               -- sha256(ip || user-agent), nullable best-effort
  success     BOOLEAN     NOT NULL DEFAULT false, -- flipped true by otp_mark_send_success
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.otp_send_log IS
  'Every OTP send attempt (success or not) — the rate-limit evidence table. Mirrors kds_pairing_attempts: log rows must survive failed requests, hence in-band errors in the RPCs. Purged after 1 day.';

CREATE INDEX IF NOT EXISTS idx_otp_send_log_phone_recent
  ON public.otp_send_log (phone, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_otp_send_log_identifier_recent
  ON public.otp_send_log (identifier, created_at DESC)
  WHERE identifier IS NOT NULL;

-- No policies at all: anon/authenticated get nothing; service_role has BYPASSRLS.
ALTER TABLE public.otp_requests  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_send_log  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.otp_requests, public.otp_send_log FROM PUBLIC, anon, authenticated;
GRANT  ALL ON public.otp_requests, public.otp_send_log TO service_role;

-- ─────────────────────────────────────────────────────────
-- 2. Service-role guard helper
--
-- The OTP RPCs must only ever run for edge functions (service-role JWT).
-- Doing this check IN the body instead of via REVOKE is what keeps the
-- function crash-safe on the bundled Postgres build (see header).
-- ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.otp_service_only()
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SET search_path = public AS $$
BEGIN
  -- current_setting('role') survives SECURITY DEFINER role switches.
  -- PostgREST ALWAYS sets a role (anon/authenticated/service_role) for
  -- browser-sourced calls, so 'none' can only mean direct internal
  -- sessions (DBA / pg_cron), which are trusted — same admission set as
  -- sweep_subscription_lifecycle's guard.
  RETURN coalesce(current_setting('role', true), 'none') IN ('service_role', 'none');
END $$;

-- ─────────────────────────────────────────────────────────
-- 3. otp_create_request — issue a code (service_role via guard)
-- ─────────────────────────────────────────────────────────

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
  SELECT count(*) INTO _n FROM public.otp_send_log
    WHERE phone = _phone AND created_at > now() - INTERVAL '60 seconds';
  IF _n >= 1 THEN
    RETURN jsonb_build_object('error', 'A code was just sent. Please wait a minute.');
  END IF;

  SELECT count(*) INTO _n FROM public.otp_send_log
    WHERE phone = _phone AND success AND created_at > now() - INTERVAL '15 minutes';
  IF _n >= 3 THEN
    RETURN jsonb_build_object('error', 'Too many codes requested. Please try again in a few minutes.');
  END IF;

  IF _identifier IS NOT NULL THEN
    SELECT count(*) INTO _n FROM public.otp_send_log
      WHERE identifier = _identifier AND created_at > now() - INTERVAL '1 hour';
    IF _n >= 8 THEN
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
   Security: DEFINER, search_path pinned to public,extensions. Service-role-only via the otp_service_only() IN-BODY guard (an ACL revoke would segfault the bundled Postgres build when anon hits it via PostgREST — see migration 20260905030000). All failure paths return in-band {"error":...}, never RAISE, so nothing rolls back.';

-- ─────────────────────────────────────────────────────────
-- 4. otp_mark_send_success — provider accepted the message
-- ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.otp_mark_send_success(_log_id BIGINT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.otp_service_only() THEN RETURN; END IF;
  UPDATE public.otp_send_log SET success = true
    WHERE id = _log_id AND success = false;
END $$;

COMMENT ON FUNCTION public.otp_mark_send_success(BIGINT) IS
  'Purpose: Flip a send-attempt log row to success after the SMS provider accepted the message (only the per-phone volume limit counts successes).
   Security: DEFINER, service-role-only via otp_service_only() guard.';

-- ─────────────────────────────────────────────────────────
-- 5. otp_verify_request — check a code (service_role via guard)
-- ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.otp_verify_request(_phone TEXT, _code TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  _r        RECORD;
  _hash     TEXT;
  _remaining INT;
  _claimed  UUID;
BEGIN
  IF NOT public.otp_service_only() THEN
    RETURN jsonb_build_object('error', 'Not available from this client');
  END IF;

  IF _phone !~ '^\+[1-9][0-9]{7,14}$' THEN
    RETURN jsonb_build_object('error', 'Invalid phone number');
  END IF;
  IF coalesce(_code, '') !~ '^[0-9]{6}$' THEN
    RETURN jsonb_build_object('error', 'Enter the 6-digit code from your SMS');
  END IF;

  SELECT * INTO _r FROM public.otp_requests
    WHERE phone = _phone AND consumed_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'No active code. Request a new one.');
  END IF;

  IF _r.expires_at < now() THEN
    UPDATE public.otp_requests SET consumed_at = now() WHERE id = _r.id;
    RETURN jsonb_build_object('error', 'Code expired. Request a new one.');
  END IF;

  IF _r.attempts >= 5 THEN
    UPDATE public.otp_requests SET consumed_at = now() WHERE id = _r.id;
    RETURN jsonb_build_object('error', 'Too many wrong attempts. Request a new code.');
  END IF;

  -- Hash (not plaintext) comparison. The hex-equality timing leak reveals
  -- nothing about the code (sha256 is one-way) and is buried in network
  -- jitter; 5 attempts + 60s send cooldown cap brute force regardless.
  _hash := encode(extensions.digest(_r.salt || ':' || _code, 'sha256'), 'hex');
  IF _hash <> _r.code_hash THEN
    UPDATE public.otp_requests SET attempts = attempts + 1 WHERE id = _r.id;
    _remaining := 4 - _r.attempts; -- attempts before this wrong one
    IF _remaining <= 0 THEN
      UPDATE public.otp_requests SET consumed_at = now() WHERE id = _r.id;
      RETURN jsonb_build_object('error', 'Too many wrong attempts. Request a new code.');
    END IF;
    RETURN jsonb_build_object('error', 'Invalid code. ' || _remaining ||
                               CASE WHEN _remaining = 1 THEN ' attempt left.' ELSE ' attempts left.' END);
  END IF;

  -- Consume atomically: a concurrent double-verify of the same code gets
  -- "already used" instead of two sessions from one SMS.
  UPDATE public.otp_requests SET consumed_at = now()
    WHERE id = _r.id AND consumed_at IS NULL
    RETURNING id INTO _claimed;
  IF _claimed IS NULL THEN
    RETURN jsonb_build_object('error', 'Code already used. Request a new one.');
  END IF;

  RETURN jsonb_build_object('ok', true);
END $$;

COMMENT ON FUNCTION public.otp_verify_request(TEXT, TEXT) IS
  'Purpose: Verify a single-use phone OTP — max 5 wrong attempts, 5-minute expiry, atomic consume. On ok the service-role caller bootstraps the auth session via admin generateLink; the user id is deterministic from the phone, so this function needs no user-data access.
   Security: DEFINER, search_path pinned. Service-role-only via otp_service_only() guard. In-band errors everywhere (no RAISE).';

-- ─────────────────────────────────────────────────────────
-- 6. Grants — crash-safe ACL shape
--
-- The bundled Postgres 17.6 (aarch64) SEGFAULTS the whole cluster when a
-- role with NO proacl entry executes a function. PostgREST calls RPCs as
-- anon, so REVOKE-only would be a one-request DB-crash DoS. Instead the
-- functions are granted to anon/authenticated but guarded inside by
-- otp_service_only() — the same pattern kds_pair_device has used since
-- the baseline. (See 20260905030000_function_acl_crash_safety.sql.)
-- ─────────────────────────────────────────────────────────

REVOKE EXECUTE ON FUNCTION public.otp_service_only() FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.otp_service_only() TO anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.otp_create_request(TEXT, TEXT) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.otp_create_request(TEXT, TEXT) TO anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.otp_mark_send_success(BIGINT) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.otp_mark_send_success(BIGINT) TO anon, authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.otp_verify_request(TEXT, TEXT) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.otp_verify_request(TEXT, TEXT) TO anon, authenticated, service_role;

COMMIT;

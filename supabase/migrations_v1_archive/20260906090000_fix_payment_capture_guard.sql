-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260906090000_fix_payment_capture_guard.sql
-- Severity: P0 — production payments NEVER registered (revenue bug)
--
-- WHAT HAPPENED (found 2026-09-06 via live prod diagnostics):
--   Razorpay successfully captured payments (e.g. pay_TYf3TT7oK89cVc,
--   ₹2 UPI, order_TYf3K2xiOsqkRR status=paid attempts=1) but our DB never
--   recorded them — orders stayed pending/placed, staff marked them 'cash'
--   by hand. Both registration paths were failing:
--
--   1. record_payment_capture rejected EVERY edge-function call with
--      'Access denied' (42501) — live-reproduced via the service key.
--      The May guard checked
--          current_setting('request.jwt.claim.role', true)
--                      IS DISTINCT FROM 'service_role'
--      but the project now uses NEW-STYLE keys (sb_secret_* / sb_publishable_*)
--      which are NOT JWTs: PostgREST sets request.jwt.claim.role to NULL for
--      them, so the guard evaluated true and rejected the very callers it
--      was meant to admit. The 2026-09-05 crash-safety migration fixed the
--      same NULL-claim trap in claim_refund_amount / record_payment_refund
--      (COALESCE with current_setting('role')) but missed this function
--      because its body "already guarded" — the guard itself was broken.
--
--   2. The Razorpay webhook never delivered payment.captured (0 webhook
--      events in payment_attempts) — the webhook isn't registered in the
--      Razorpay dashboard, or is registered with a different secret/URL.
--      That part is an OWNER ACTION (dashboard config), not a schema fix;
--      with (1) fixed, the client-verify path registers payments alone
--      (it is also the path the PaymentDialog uses).
--
-- FIX:
--   * record_payment_capture: rewrite the guard to the same NULL-safe
--     service check the other money RPCs use — COALESCE over the claim
--     and the session role (PostgREST always sets `role`). Anon callers
--     still get 'Access denied' (verified in the regression test).
--   * mark_order_paid / set_payment_method: grant anon entries. Prod runs
--     the same crash-prone aarch64 Postgres 17.6 as local; ~50 functions
--     had authenticated-only ACLs. Missing an anon entry means one
--     unauthenticated /rest/v1/rpc/<name> call SIGSEGVs the whole cluster.
--     These two are on the money path (PaymentDialog calls both from the
--     anon-reachable client), so they get fixed here; the rest of the
--     sweep is a follow-up migration.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- 1. The actual payment-capture fix: NULL-safe service-role guard.
CREATE OR REPLACE FUNCTION public.record_payment_capture(
  _order_id UUID, _method TEXT, _rzp_order_id TEXT, _rzp_payment_id TEXT, _rzp_signature TEXT,
  _paid_amount_paise BIGINT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _o RECORD; _expected_paise BIGINT;
  _is_service BOOLEAN := COALESCE(current_setting('request.jwt.claim.role', true), current_setting('role', true)) = 'service_role';
BEGIN
  -- SECURITY: only the edge functions (service secret key). NULL-safe:
  -- new-style keys carry no jwt claims, so the claim alone is NULL —
  -- fall back to the session role PostgREST always sets (AGENTS.md).
  IF NOT _is_service THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO _o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF _o.payment_status = 'paid' THEN RETURN jsonb_build_object('id', _o.id, 'already_paid', true); END IF;

  -- Amount sanity check (tolerance ₹1 = 100 paise)
  IF _paid_amount_paise IS NOT NULL THEN
    _expected_paise := ROUND(_o.total_amount * 100)::BIGINT;
    IF ABS(_paid_amount_paise - _expected_paise) > 100 THEN
      RAISE EXCEPTION 'Payment amount mismatch';
    END IF;
  END IF;

  UPDATE public.orders SET
    payment_status = 'paid',
    paid_at = now(),
    payment_method = COALESCE(_method, payment_method),
    razorpay_order_id = COALESCE(_rzp_order_id, razorpay_order_id),
    razorpay_payment_id = COALESCE(_rzp_payment_id, razorpay_payment_id),
    razorpay_signature = COALESCE(_rzp_signature, razorpay_signature),
    status = CASE WHEN status = 'placed' THEN 'accepted'::public.order_status ELSE status END,
    accepted_at = CASE WHEN status = 'placed' THEN COALESCE(accepted_at, now()) ELSE accepted_at END
  WHERE id = _order_id;

  -- Loyalty is handled by the credit_loyalty_on_paid trigger (fires on
  -- payment_status change). Do NOT insert loyalty rows here — that caused
  -- double-credit. The trigger is the single source of truth.

  RETURN jsonb_build_object('id', _o.id, 'paid', true);
END $$;

COMMENT ON FUNCTION public.record_payment_capture(UUID, TEXT, TEXT, TEXT, TEXT, BIGINT) IS
  'Records a Razorpay payment capture. SECURITY: service-role only (NULL-safe check — new-style keys carry no jwt claims). Called exclusively by razorpay-verify / razorpay-webhook edge functions.';

-- 2. Crash-safe ACLs for the two money-path client RPCs (anon entries +
--    in-body guards already reject unauthorised callers).
GRANT EXECUTE ON FUNCTION public.mark_order_paid(UUID) TO anon;
GRANT EXECUTE ON FUNCTION public.set_payment_method(UUID, TEXT) TO anon;

-- 3. Drop the temporary diagnostics table left on prod by the 2026-09-06
--    payment investigation (was exposed to anon for reading results).
DROP TABLE IF EXISTS public._temp_diag;

COMMIT;

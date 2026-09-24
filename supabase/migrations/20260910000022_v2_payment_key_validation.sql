-- v2.22 — per-cafe Razorpay key format validation (2026-09-24)
--
-- Found when the owner asked "how are you verifying razorpay keys for each
-- cafe — they are taking any values as razorpay keys": set_cafe_payment_
-- account accepted ANY non-empty key id + any ≥20-char secret. Garbage
-- values flipped cafes.online_payments_enabled (trigger) and customers then
-- saw a "Pay Online" option that could never work — checkout died inside
-- Razorpay with an opaque error, and support had no signal.
--
-- Fix (defense in depth alongside the razorpay-validate-keys edge function
-- that the Settings UI now calls for a LIVE credentials check):
--   1. key id must match Razorpay's documented shape rzp_test_…/rzp_live_…
--   2. webhook secret, when provided, must be ≥ 8 chars (Razorpay issues 16+)
-- Errors stay in-band (jsonb {"error": …}) — never RAISE — so the attempt
-- audit semantics of this SECURITY DEFINER function are unaffected.

create or replace function public.set_cafe_payment_account(
  _razorpay_key_id text, _razorpay_key_secret text, _razorpay_webhook_secret text
)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  _u uuid := (select auth.uid());
  _cafe_id uuid;
  _is_service boolean := public.is_service_caller();
  _had_account boolean;
begin
  if _u is null and not _is_service then
    raise exception 'Not signed in';
  end if;

  -- Lock the cafe row: serialises concurrent configure/disconnect calls so
  -- the flag trigger + audit rows can never interleave into a half-state.
  select id into _cafe_id from public.cafes
  where owner_user_id = _u
  order by created_at asc limit 1
  for update;
  if _cafe_id is null then raise exception 'You must own a cafe first'; end if;

  select exists (select 1 from public.cafe_payment_accounts where cafe_id = _cafe_id)
    into _had_account;

  if _razorpay_key_id is null and _razorpay_key_secret is null and _razorpay_webhook_secret is null then
    delete from public.cafe_payment_accounts where cafe_id = _cafe_id;
    -- Audit trail: fixed event type + fixed shape (caller-chosen free text
    -- can't reach the audit trail). Inlined — NOT a helper function: a
    -- separate internal-only function would sit in the crash-prone
    -- no-ACL-entry shape (P0 law) since PostgREST lists every public
    -- function, granted or not.
    insert into public.security_audit_log (event_type, user_id, cafe_id, details)
    values ('payment_account.disconnected', _u, _cafe_id,
            jsonb_build_object('via', 'set_cafe_payment_account'));
    return jsonb_build_object('configured', false);
  end if;

  if coalesce(length(btrim(_razorpay_key_id)), 0) = 0
     or coalesce(length(btrim(_razorpay_key_secret)), 0) = 0 then
    return jsonb_build_object('error', 'Both key id and key secret are required');
  end if;
  if length(_razorpay_key_secret) < 20 then
    return jsonb_build_object('error', 'That key secret looks too short — check you copied the full secret');
  end if;
  -- NEW (v2.22): Razorpay key ids are always rzp_test_<token> or rzp_live_<token>.
  if btrim(_razorpay_key_id) !~ '^rzp_(test|live)_[A-Za-z0-9]+$' then
    return jsonb_build_object('error',
      'Razorpay key ids look like rzp_test_… or rzp_live_… — check you copied the Key Id (not the secret)');
  end if;
  -- NEW (v2.22): webhook secret is optional, but if provided it must be real.
  if nullif(btrim(coalesce(_razorpay_webhook_secret, '')), '') is not null
     and length(btrim(_razorpay_webhook_secret)) < 8 then
    return jsonb_build_object('error',
      'That webhook secret looks too short — copy it fully from your Razorpay dashboard');
  end if;

  insert into public.cafe_payment_accounts
    (cafe_id, razorpay_key_id, razorpay_key_secret, razorpay_webhook_secret, configured_at)
  values (_cafe_id, btrim(_razorpay_key_id), btrim(_razorpay_key_secret),
          nullif(btrim(coalesce(_razorpay_webhook_secret, '')), ''), now())
  on conflict (cafe_id) do update set
    razorpay_key_id = excluded.razorpay_key_id,
    razorpay_key_secret = excluded.razorpay_key_secret,
    razorpay_webhook_secret = excluded.razorpay_webhook_secret,
    configured_at = now(),
    updated_at = now();

  insert into public.security_audit_log (event_type, user_id, cafe_id, details)
  values (
    case when _had_account then 'payment_account.replaced' else 'payment_account.configured' end,
    _u, _cafe_id,
    jsonb_build_object('via', 'set_cafe_payment_account',
                       'key_id', btrim(_razorpay_key_id))
  );
  return jsonb_build_object('configured', true, 'key_id', btrim(_razorpay_key_id));
end $$;

-- Re-assert the crash-safe ACL shape (P0 law): PostgREST lists every public
-- function; CREATE OR REPLACE keeps grants, but this makes the guarantee
-- explicit so the p0-crash-safety regression suite never trips on it.
grant execute on function public.set_cafe_payment_account(text, text, text) to anon, authenticated;

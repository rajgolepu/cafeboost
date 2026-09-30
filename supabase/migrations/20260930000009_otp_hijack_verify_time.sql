-- ═══════════════════════════════════════════════════════════════════════════
-- OTP PRE-HIJACK DEFENSE, TAKE 2 (supersedes the auth.users INSERT trigger
-- from 20260930000004)
--
-- The INSERT trigger was the wrong mechanism. Verified against real gotrue
-- (local stack, 2026-09-30): BOTH admin.createUser and admin.generateLink
-- mint a RANDOM password for every user they create, so "password-bearing
-- INSERT on the synthetic domain" is what a LEGITIMATE first OTP login looks
-- like — the trigger broke every first-ever customer login ("Database error
-- saving new user"), and no INSERT-time discriminator exists: /signup and
-- /admin/* arrive as the same role with the same columns, and signUp
-- metadata (which could carry any marker) is attacker-controlled anyway.
--
-- The neutralization therefore moves to VERIFY TIME, where it is actually
-- stronger: on every OTP login, otp-verify rotates the account password to
-- a fresh random value and revokes all sessions BEFORE returning the token.
--
--   * attacker pre-seeds <phone>@otp.cafeboost.app via /signup with a
--     password they know → the account sits empty (no data exists yet)
--   * victim's first OTP login links into it → password rotated to an
--     unknown value + all sessions globally revoked
--   * the attacker's known credential is dead and cannot be re-established
--     (/signup on an existing email is refused; password reset needs a
--     mailbox the synthetic domain doesn't have) — the seed is spent
--   * the UPDATE trigger from 20260930000004 stays: nobody can ever MOVE a
--     password-bearing account onto the synthetic domain
-- ═══════════════════════════════════════════════════════════════════════════

drop trigger if exists trg_no_password_on_otp_domain_ins on auth.users;

-- The UPDATE trigger narrows to EMAIL CHANGES only. The 20260930000004
-- version also fired on encrypted_password updates, which blocks the
-- verify-time rotation (a password write on an account ALREADY on the
-- domain is the defense working, not an attack). An email MOVE onto the
-- domain by a password-bearing account stays blocked.
create or replace function public.reject_password_on_otp_domain()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if TG_OP = 'UPDATE' and new.email is not distinct from old.email then
    return new; -- password-only write (rotation/reset) on an existing OTP account
  end if;
  if new.email is not null
     and lower(new.email) like '%@otp.cafeboost.app'
     and coalesce(new.encrypted_password, '') <> ''
  then
    raise exception 'Password signups on this email domain are not allowed (reserved for phone-OTP accounts)';
  end if;
  return new;
end $$;

-- The guard becomes a SIGNAL, not a refusal: otp-verify logs pre-seeded
-- accounts (ops visibility) and proceeds — rotation neutralizes them.
create or replace function public.otp_assert_otp_owned_account(p_email text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'auth'
as $$
declare
  _has_password boolean;
  _user_id uuid;
begin
  if not public.otp_service_only() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if p_email is null or p_email = '' then
    return jsonb_build_object('error', 'bad request');
  end if;

  select coalesce(encrypted_password, '') <> '', id
    into _has_password, _user_id
  from auth.users
  where lower(email) = lower(p_email)
  limit 1;

  return jsonb_build_object(
    'ok', true,
    'has_password', coalesce(_has_password, false),
    'user_id', _user_id
  );
end $$;

comment on function public.otp_assert_otp_owned_account(text) is
  'Service-only: reports whether the synthetic-domain account already carries a password (possible pre-seed). otp-verify logs it and rotates the password on login — see migration header for why INSERT-time refusal is unworkable.';

notify pgrst, 'reload schema';

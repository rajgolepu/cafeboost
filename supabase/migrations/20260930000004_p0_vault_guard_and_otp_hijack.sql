-- ═══════════════════════════════════════════════════════════════════════════
-- P0 SECURITY — anon-readable vault secret + phone-OTP account pre-hijack
-- (full-product audit 2026-09-30; follows the 20260927000001 guard series)
--
-- 1. _get_push_auth(): the 20260927000001 fix guarded on
--    request.jwt.claim.role — a GUC PostgREST does NOT set on this stack
--    (proven in production by the v2.24 incident, see 20260910000025:3-5).
--    Unset coalesced to '' which is not in the ('anon','authenticated') deny
--    list, so every anonymous REST caller passed the guard and reached the
--    vault lookup. The regression test only passed because the LOCAL vault is
--    empty (vacuous pass, noted in-test). Fix: guard with the canonical
--    otp_service_only() admission (service_role / trusted internal sessions
--    only) and DELETE the legacy service_role_key vault fallback — with it,
--    this function was a potential total-takeover primitive, not just a
--    push-secret read.
--
-- 2. _push_edge_url(): same hardening for consistency (returns only the
--    public functions URL, but there is no reason for browser roles to read
--    it — every caller is a DB trigger).
--
-- 3. export_my_data(): the same dead-GUC idiom failing the OTHER way — the
--    guard demanded request.jwt.claim.role = 'authenticated', which never
--    matches, so DPDP s.11 data export silently returned "Access denied" for
--    every real user. The guard is redundant: the auth.uid() check below
--    already refuses anonymous callers. Removed.
--
-- 4. Phone-OTP account pre-hijack: OTP logins map deterministically to
--    <phone-digits>@otp.cafeboost.app (otp-verify syntheticEmail), and
--    generateLink() upserts/links into whatever account already owns that
--    email — with no check that it is an OTP-owned account. Owner signup is
--    open email+password, so an attacker could pre-seed a password account on
--    any victim phone's synthetic address and inherit the victim's identity,
--    orders and loyalty at their first OTP login. Two closes:
--      a) auth.users BEFORE INSERT/UPDATE trigger — refuse password-bearing
--         accounts on the synthetic domain (no future seed possible);
--      b) otp_assert_otp_owned_account() — service-only RPC called by
--         otp-verify before generateLink, rejecting synthetic-email accounts
--         that ALREADY carry a password (existing seeds, prod included).
--    Legitimate prior OTP logins for the same phone create the account
--    WITHOUT a password, so the discriminator is exact.
--
-- The crash-safety law holds throughout: every function keeps anon +
-- authenticated EXECUTE grants; rejection happens in-body.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. _get_push_auth — canonical admission set ───────────────────────────
create or replace function public._get_push_auth()
returns text
language plpgsql
security definer
set search_path to 'public', 'vault'
as $$
declare
  _key text;
begin
  -- Canonical admission: service_role + trusted internal sessions (DB
  -- triggers, cron, DBA — where PostgREST never set a role). Browser roles
  -- ('anon'/'authenticated', set by PostgREST via SET ROLE) are refused.
  if not public.otp_service_only() then
    return null;
  end if;

  begin
    select decrypted_secret into _key
    from vault.decrypted_secrets
    where name = 'push_internal_secret' limit 1;
    if _key is not null and _key <> '' then return _key; end if;
  exception when others then null;
  end;

  -- No legacy fallback by design: an unset push_internal_secret means push
  -- is unconfigured and callers degrade to "push disabled". (The removed
  -- service_role_key fallback would have handed the platform master key to
  -- this function's callers — the exact escalation this file exists to
  -- prevent.)
  return null;
end $$;

-- ── 2. _push_edge_url — same admission set ────────────────────────────────
create or replace function public._push_edge_url()
returns text
language plpgsql
stable
security definer
set search_path to 'public', 'vault'
as $$
declare _url text;
begin
  if not public.otp_service_only() then
    return null;
  end if;

  begin
    select decrypted_secret into _url from vault.decrypted_secrets
    where name = 'push_edge_url' limit 1;
    if _url is not null and _url <> '' and _url like 'http%' then
      return rtrim(_url, '/');
    end if;
  exception when others then null;
  end;

  begin
    _url := current_setting('app.settings.push_edge_url', true);
    if _url is not null and _url <> '' and _url like 'http%' then
      return rtrim(_url, '/');
    end if;
  exception when others then null;
  end;

  return null;
end $$;

-- ── 3. export_my_data — drop the dead guard, keep auth.uid() ──────────────
create or replace function public.export_my_data()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _uid uuid;
  _out jsonb;
begin
  -- Crash-safe: any role may CALL (proacl entry exists). auth.uid() is the
  -- single authoritative caller identity on this stack (the v2.24 incident
  -- proved request.jwt.claim.* GUCs are never set here) and refuses anon by
  -- returning NULL.
  _uid := auth.uid();
  if _uid is null then
    return jsonb_build_object('error', 'Not signed in');
  end if;

  select jsonb_build_object(
    'exported_at', now(),
    'profile', (select row_to_json(p) from (
        select user_id, role, full_name, phone, email, birthday, created_at, updated_at
        from public.profiles where user_id = _uid
      ) p),
    'orders', coalesce((select jsonb_agg(row_to_json(o)) from (
        select id, cafe_id, status, source, table_no, subtotal, tax_amount,
               total_amount, payment_status, payment_method, created_at
        from public.orders where customer_user_id = _uid
        order by created_at desc
      ) o), '[]'::jsonb),
    'order_items', coalesce((select jsonb_agg(row_to_json(oi)) from (
        select oi.order_id, oi.name as item_name, oi.quantity, oi.price
        from public.order_items oi
        join public.orders o on o.id = oi.order_id
        where o.customer_user_id = _uid
      ) oi), '[]'::jsonb),
    'bookings', coalesce((select jsonb_agg(row_to_json(b)) from (
        select id, cafe_id, booking_date, booking_time, persons, status, created_at
        from public.bookings where customer_user_id = _uid
        order by created_at desc
      ) b), '[]'::jsonb),
    'loyalty', coalesce((select jsonb_agg(row_to_json(lm)) from (
        select lm.cafe_id, c.name as cafe_name, lm.loyalty_points, lm.total_visits, lm.created_at
        from public.loyalty_memberships lm
        join public.cafes c on c.id = lm.cafe_id
        where lm.customer_user_id = _uid
      ) lm), '[]'::jsonb)
  ) into _out;

  return _out;
end $$;

-- ── 4a. auth.users trigger — no password-bearing accounts on the OTP domain
create or replace function public.reject_password_on_otp_domain()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.email is not null
     and lower(new.email) like '%@otp.cafeboost.app'
     and coalesce(new.encrypted_password, '') <> ''
  then
    raise exception 'Password signups on this email domain are not allowed (reserved for phone-OTP accounts)';
  end if;
  return new;
end $$;

drop trigger if exists trg_no_password_on_otp_domain_ins on auth.users;
create trigger trg_no_password_on_otp_domain_ins
before insert on auth.users
for each row execute function public.reject_password_on_otp_domain();

-- UPDATE OF (not all updates): only email/password writes re-check, so the
-- hot gotrue metadata touches (generateLink upserts) never re-enter here.
drop trigger if exists trg_no_password_on_otp_domain_upd on auth.users;
create trigger trg_no_password_on_otp_domain_upd
before update of email, encrypted_password on auth.users
for each row execute function public.reject_password_on_otp_domain();

-- ── 4b. otp-verify pre-link assertion — catch EXISTING seeds ──────────────
create or replace function public.otp_assert_otp_owned_account(p_email text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'auth'
as $$
begin
  if not public.otp_service_only() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if p_email is null or p_email = '' then
    return jsonb_build_object('error', 'bad request');
  end if;

  -- A password-bearing account on the synthetic OTP domain can only be a
  -- pre-seeded hijack attempt: customers never create auth accounts by email
  -- (profile email is a profiles column, not an auth account), owner signup
  -- is blocked from this domain by the 4a trigger, and prior legitimate OTP
  -- logins create the account WITHOUT a password.
  if exists (
    select 1 from auth.users
    where lower(email) = lower(p_email)
      and coalesce(encrypted_password, '') <> ''
  ) then
    return jsonb_build_object('error', 'otp domain account has password identity');
  end if;

  return jsonb_build_object('ok', true);
end $$;

-- Crash-safety ACLs: grant stays, in-body guards reject. (PostgREST 404s
-- trigger-signature functions before the ACL check, but grant anyway —
-- the 2026-09-05 segfault law leaves nothing to chance.)
grant execute on function public.reject_password_on_otp_domain()   to anon, authenticated;
grant execute on function public.otp_assert_otp_owned_account(text) to anon, authenticated;

comment on function public._get_push_auth() is
  'Vault reader for push trigger paths. Admits service_role / internal sessions only (otp_service_only); browser roles get NULL. No service_role_key fallback by design.';
comment on function public.reject_password_on_otp_domain() is
  'Auth trigger: blocks password-bearing auth.users rows on @otp.cafeboost.app — the synthetic domain is reserved for phone-OTP accounts (pre-hijack defense, seed-side).';
comment on function public.otp_assert_otp_owned_account(text) is
  'Service-only: called by otp-verify before generateLink to refuse synthetic-domain accounts that already carry a password (pre-hijack defense, existing-seed side).';

notify pgrst, 'reload schema';

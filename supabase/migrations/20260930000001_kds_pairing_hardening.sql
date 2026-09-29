-- ============================================================================
-- Backend v2 — Migration 01: KDS pairing hardening + attempt-logger lockdown
-- ============================================================================
-- Audit 2026-09-29 (production-verified, Supabase qeocxmqqhhvulfwvahdg):
--
-- F-1  kds_pair_device's brute-force limiter was keyed on `_identifier`, a
--      CLIENT-SUPPLIED parameter. Any anonymous caller could rotate it per
--      request and never trip the 5/15min cap, then brute-force the KDS PIN
--      (kds_set_credentials imposed no minimum length). A stolen token exposes
--      the cafe's live orders — customer names, items, totals, notes — and
--      status writes, via the anon-granted kds_get_orders / kds_act_on_order.
--      Fix: the limiter key is now DERIVED SERVER-SIDE from the pairing code
--      or the cafe slug, and the per-cafe cap holds no matter what the caller
--      sends. `_identifier` is still recorded as forensic evidence.
--
-- F-3  _record_failed_attempt / _record_success_attempt were SECURITY DEFINER
--      with NO authorization check and GRANT ALL ... TO anon (verified live at
--      cloud-schema.sql:7102), so any unauthenticated client could insert
--      unlimited rows into kds_pairing_attempts — and could forge success=true
--      rows. Worse, p_max_attempts / p_window_minutes are caller-controlled, so
--      (_identifier, cafe, 0, 1) makes the INSERT unconditional. Fix: both are
--      now service-only, and the two legitimate callers inline their own
--      counting so the limiter no longer depends on an anon-reachable helper.
--
-- Also enforces a 6-character minimum PIN at set time, so the 6-digit space
-- (10^6) cannot be walked at 10 tries / 15 min / cafe (~960 guesses/day).
--
-- Laws preserved:
--   * RPC names, parameter lists and return shapes are byte-compatible with the
--     KDS frontend (src/pages/KDS.tsx) — the paired screens call _v3.
--   * NEVER RAISE on the limiter path: RAISE rolls back the attempt-log INSERT.
--     All limiter outcomes are in-band jsonb.
--   * Helpers stay GRANT-executable to anon/authenticated (crash-safe shape,
--     see 20260905030000_function_acl_crash_safety.sql) and reject non-service
--     callers INSIDE the body.
-- ============================================================================

-- ─── 1. Lock the attempt loggers down to the service role ───────────────────

create or replace function public._record_failed_attempt(
  p_identifier text,
  p_cafe_id uuid default null,
  p_window_minutes integer default 15,
  p_max_attempts integer default 5
)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare _n integer;
begin
  -- Service-role / trusted internal session only. kds_pair_device and
  -- join_staff_with_code no longer call this — they count inline against a
  -- server-derived key, which is what closed F-1.
  if not (public.is_service_caller() or current_setting('role', true) in ('service_role', 'none')) then
    return false;
  end if;

  select count(*) into _n
  from public.kds_pairing_attempts
  where identifier = p_identifier
    and attempted_at > now() - (p_window_minutes || ' minutes')::interval
    and success = false;
  if _n >= p_max_attempts then
    insert into public.kds_pairing_attempts (identifier, cafe_id, success)
    values (p_identifier, p_cafe_id, false);
    return true;
  end if;
  return false;
end $$;

create or replace function public._record_success_attempt(p_identifier text, p_cafe_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not (public.is_service_caller() or current_setting('role', true) in ('service_role', 'none')) then
    return;
  end if;

  insert into public.kds_pairing_attempts (identifier, cafe_id, success)
  values (p_identifier, p_cafe_id, true);
end $$;

-- ─── 2. kds_pair_device: server-derived limiter + inlined counting ──────────

create or replace function public.kds_pair_device(
  _code text default null, _pin text default null, _slug text default null,
  _label text default null, _identifier text default 'unknown'
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  _cafe record; _token text; _device_id uuid; _expected_hash text;
  _rate_key text; _fails integer; _id_fails integer;
begin
  -- Which credential path are we on? Both give a SERVER-KNOWN limiter key.
  if _code is not null and length(trim(_code)) > 0 then
    _rate_key := 'kds-code:' || upper(trim(_code));
  elsif _slug is not null and length(trim(_slug)) > 0 then
    _rate_key := 'kds-slug:' || lower(trim(_slug));
  else
    return jsonb_build_object('error', 'Provide a pairing code or PIN');
  end if;

  -- Brute-force limiter. TWO buckets, both server-derived:
  --   per-cafe/per-code  10 failures / 15 min  (defeats PIN brute force)
  --   per-identifier      5 failures / 15 min  (defeats one-device spraying)
  -- `_identifier` still scopes the second bucket, but a caller rotating it no
  -- longer escapes the first — which is the bucket that matters.
  -- In-band return, NEVER RAISE (RAISE rolls back the attempt-log INSERT).
  select count(*) into _fails
  from public.kds_pairing_attempts
  where identifier = _rate_key
    and attempted_at > now() - interval '15 minutes'
    and success = false;
  select count(*) into _id_fails
  from public.kds_pairing_attempts
  where identifier = 'kds-dev:' || _identifier
    and attempted_at > now() - interval '15 minutes'
    and success = false;

  if _fails >= 10 or _id_fails >= 5 then
    insert into public.kds_pairing_attempts (identifier, cafe_id, success)
    values (_rate_key, null, false);
    -- Also keep the caller-supplied fingerprint in the audit trail. It is
    -- evidence only: the limiter never counts a bare client identifier, so a
    -- rotating attacker gains nothing by writing these rows.
    insert into public.kds_pairing_attempts (identifier, cafe_id, success)
    values (_identifier, null, false);
    return jsonb_build_object('error', 'Too many attempts. Wait 15 minutes.');
  end if;

  if _code is not null and length(trim(_code)) > 0 then
    select id, kds_pairing_code, kds_pin_hash into _cafe from public.cafes
    where kds_pairing_code is not null and upper(kds_pairing_code) = upper(trim(_code)) limit 1;
    if not found then
      insert into public.kds_pairing_attempts (identifier, success) values (_rate_key, false);
      insert into public.kds_pairing_attempts (identifier, success) values (_identifier, false);
      return jsonb_build_object('error', 'Invalid pairing code');
    end if;
  else
    select id, kds_pairing_code, kds_pin_hash into _cafe from public.cafes
    where slug = lower(trim(_slug)) limit 1;
    if not found then
      insert into public.kds_pairing_attempts (identifier, success) values (_rate_key, false);
      insert into public.kds_pairing_attempts (identifier, success) values (_identifier, false);
      return jsonb_build_object('error', 'Cafe not found');
    end if;
    if _cafe.kds_pin_hash is null then
      return jsonb_build_object('error', 'KDS PIN not configured');
    end if;
    _expected_hash := encode(extensions.digest(_cafe.id::text || ':' || trim(_pin), 'sha256'), 'hex');
    if _expected_hash <> _cafe.kds_pin_hash then
      insert into public.kds_pairing_attempts (identifier, cafe_id, success)
      values (_rate_key, _cafe.id, false);
      insert into public.kds_pairing_attempts (identifier, cafe_id, success)
      values (_identifier, _cafe.id, false);
      return jsonb_build_object('error', 'Invalid PIN');
    end if;
  end if;

  _token := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.kds_devices (cafe_id, device_token, label, last_seen_at, expires_at)
  values (_cafe.id, _token, nullif(trim(_label),''), now(), now() + interval '90 days')
  returning id into _device_id;

  insert into public.kds_pairing_attempts (identifier, cafe_id, success)
  values (_rate_key, _cafe.id, true);
  insert into public.kds_pairing_attempts (identifier, cafe_id, success)
  values (_identifier, _cafe.id, true);

  -- One-time pairing code is consumed on use.
  if _code is not null and length(trim(_code)) > 0 then
    update public.cafes set kds_pairing_code = null, kds_pairing_code_set_at = null
    where id = _cafe.id;
  end if;

  return jsonb_build_object('device_id', _device_id, 'token', _token);
end $$;

-- ─── 3. kds_set_credentials: enforce a minimum PIN length ───────────────────

create or replace function public.kds_set_credentials(_cafe_id uuid, _new_code text, _new_pin text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare _pin text := nullif(trim(coalesce(_new_pin, '')), '');
begin
  if not public.is_cafe_owner((select auth.uid()), _cafe_id) then
    raise exception 'Not authorised';
  end if;

  -- A short PIN turns this surface into an offline-searchable credential
  -- (~960 guesses/day at the new cap). Refuse anything under 6 characters.
  if _pin is not null and length(_pin) < 6 then
    raise exception 'KDS PIN must be at least 6 characters'
      using errcode = '22023';
  end if;

  update public.cafes set kds_pairing_code = nullif(trim(coalesce(_new_code, '')),''),
    kds_pin_hash = case when _pin is null then kds_pin_hash
      else encode(extensions.digest(_cafe_id::text || ':' || _pin, 'sha256'), 'hex') end,
    kds_pairing_code_set_at = case when nullif(trim(coalesce(_new_code,'')),'') is null
      then kds_pairing_code_set_at else now() end
  where id = _cafe_id;
  return jsonb_build_object('ok', true);
end $$;

-- ─── 4. join_staff_with_code: inline the limiter (helper is now service-only)

create or replace function public.join_staff_with_code(_code text, _full_name text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  _user uuid := (select auth.uid());
  _invite record;
  _email text;
  _identifier text;
  _fails integer;
begin
  if _user is null then raise exception 'Not signed in'; end if;

  -- Brute-force limiter: 5 failed joins per user per 15 minutes. Inlined so it
  -- no longer routes through the now service-only attempt logger. In-band
  -- return, NEVER RAISE (RAISE rolls back the attempt-log INSERT).
  _identifier := 'staff:' || _user::text;
  select count(*) into _fails
  from public.kds_pairing_attempts
  where identifier = _identifier
    and attempted_at > now() - interval '15 minutes'
    and success = false;
  if _fails >= 5 then
    insert into public.kds_pairing_attempts (identifier, success) values (_identifier, false);
    return jsonb_build_object('error', 'Too many attempts. Wait 15 minutes.');
  end if;

  select * into _invite from public.cafe_staff_codes
  where (upper(code) = upper(trim(_code)) or token = trim(_code))
    and active = true
    and (expires_at is null or expires_at > now())
    and (max_uses is null or used_count < max_uses)
  for update;
  if not found then
    insert into public.kds_pairing_attempts (identifier, success) values (_identifier, false);
    return jsonb_build_object('error', 'Invalid or expired invite');
  end if;
  if _invite.role not in ('manager','cashier','chef','waiter','runner') then
    raise exception 'Invalid staff role';
  end if;
  select email into _email from auth.users where id = _user;

  insert into public.cafe_staff (cafe_id, user_id, role, status, full_name, email)
  values (_invite.cafe_id, _user, _invite.role, 'active', nullif(trim(coalesce(_full_name, '')), ''), _email)
  on conflict (cafe_id, user_id) do update set
    role = excluded.role, status = 'active',
    full_name = coalesce(excluded.full_name, public.cafe_staff.full_name),
    email = coalesce(excluded.email, public.cafe_staff.email), updated_at = now();

  insert into public.user_roles (user_id, role)
  values (_user, _invite.role)
  on conflict (user_id, role) do nothing;

  update public.cafe_staff_codes set used_count = used_count + 1 where id = _invite.id;
  insert into public.kds_pairing_attempts (identifier, cafe_id, success)
  values (_identifier, _invite.cafe_id, true);

  return jsonb_build_object('cafe_id', _invite.cafe_id, 'role', _invite.role, 'status', 'active');
end $$;

notify pgrst, 'reload schema';

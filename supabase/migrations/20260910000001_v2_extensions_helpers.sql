-- ============================================================================
-- Backend v2 — Migration 01: extensions, enums, canonical helper layer
-- ============================================================================
-- Clean-slate rebuild of the CafeBoost database (see docs/BACKEND_V2.md).
-- This migration is the FOUNDATION layer; it owns:
--   * the enum vocabulary (one mechanism per concept — no duplicate CHECKs)
--   * the canonical tenancy predicates used by every RLS policy
--   * the platform-law helpers: is_service_caller() (NULL-safe service-role
--     detection — the bug class that caused 3 production incidents),
--     otp_service_only(), and the _record_failed_attempt limiter primitive.
--
-- PLATFORM LAWS ENCODED HERE (do not regress — p0-crash-safety.test.ts pins):
--   1. NEVER REVOKE-only a function. Bundled PG 17.6 (aarch64) SEGFAULTS the
--      whole cluster when a role with NO proacl entry executes it, and
--      PostgREST exposes every public function to anon. All grants happen in
--      migration 12 (the sweep) — never grant here, never REVOKE anywhere.
--   2. Service-role detection must be NULL-safe: new-style publishable keys
--      carry no JWT claim, so current_setting('request.jwt.claim.role') is
--      NULL. COALESCE with current_setting('role', true) — the single
--      authoritative source PostgREST always sets for browser callers.
--   3. plpgsql RAISE rolls back everything the function did, including
--      attempt-log INSERTs. Log-then-fail flows must return in-band
--      {"error": ...} — see _record_failed_attempt + its callers.
--
-- Dropped v1 vocabulary conflicts (documented decisions):
--   * waitlist_status: v1 enum had active/promoted/cancelled/expired, but the
--     live join_waitlist wrote 'waiting' and leave_waitlist wrote 'left' —
--     neither value was IN the enum, so the waitlist never worked at runtime
--     (verified: 0 rows with waitlist_status set in the live DB). v2 enum is
--     exactly the values the shipped code writes: active, promoted, cancelled,
--     left. 'expired' is dropped (nothing ever set it).
--   * bookings status: 'waitlisted' enum value dropped (never used as status;
--     waitlist-ness is expressed by waitlist_status). 'completed' KEPT (owner
--     complete_booking sets it — verified live data contains it).
--   * orders status: 'delivered' dropped (never written by any code path).
-- ============================================================================

-- ─── Extensions (all present in the Supabase bundle) ─────────────────────
create extension if not exists pgcrypto;
create extension if not exists "uuid-ossp";
create extension if not exists pg_net;
create extension if not exists pg_cron;
create extension if not exists pg_stat_statements;

-- ─── Enums (THE single vocabulary per concept) ────────────────────────────

create type public.app_role as enum (
  'owner', 'customer', 'manager', 'cashier', 'chef', 'waiter', 'runner', 'super_admin'
);

create type public.order_status as enum (
  'placed', 'accepted', 'preparing', 'ready', 'served', 'completed', 'cancelled'
);

create type public.payment_status as enum (
  'pending', 'paid', 'failed', 'refunded'
);

create type public.refund_status as enum (
  'none', 'requested', 'refunded', 'rejected'
);

create type public.order_source as enum (
  'qr', 'app', 'walk_in', 'table'
);

create type public.order_priority as enum (
  'low', 'normal', 'high', 'vip'
);

create type public.booking_status as enum (
  'pending', 'confirmed', 'checked_in', 'no_show', 'cancelled', 'completed'
);

create type public.waitlist_status as enum (
  'active', 'promoted', 'cancelled', 'left'
);

create type public.table_status as enum (
  'available', 'occupied', 'reserved', 'cleaning', 'out_of_service'
);

create type public.subscription_status as enum (
  'trialing', 'active', 'past_due', 'cancelled', 'paused'
);

create type public.loyalty_txn_type as enum (
  'earned', 'redeemed', 'manual'
);

create type public.reward_kind as enum (
  'points', 'visits', 'birthday', 'referral'
);

create type public.redemption_status as enum (
  'pending', 'redeemed', 'cancelled'
);

create type public.notification_kind as enum (
  'new_order', 'new_booking', 'new_customer', 'reward_redeemed',
  'order_update', 'info', 'billing'
);

-- ─── Canonical tenancy predicates ─────────────────────────────────────────
-- NOTE on placement: plpgsql function bodies are NOT validated at creation
-- (table references resolve at call time), so these can be created here even
-- though their tables arrive in migrations 02-09. The three LANGUAGE SQL
-- predicates (is_super_admin, is_on_shift, role_on_shift_count) ARE validated
-- at creation and are therefore defined in the migrations that create their
-- tables (02 and 04). THE canonical model (docs/BACKEND_V2.md §Identity):
--   * ownership:   cafes.owner_user_id      (is_cafe_owner)
--   * staff:       cafe_staff status='active' (is_active_cafe_staff /
--                  has_cafe_staff_role)
--   * platform:    user_roles               (is_super_admin / has_role)
-- Everything else (profiles.role, profiles.cafe_id) is DISPLAY-ONLY.

create or replace function public.is_cafe_owner(_user_id uuid, _cafe_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  return exists (select 1 from public.cafes where id = _cafe_id and owner_user_id = _user_id);
end $$;

create or replace function public.is_active_cafe_staff(_user_id uuid, _cafe_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  return exists (
    select 1 from public.cafe_staff
    where user_id = _user_id and cafe_id = _cafe_id and status = 'active'
  );
end $$;

create or replace function public.has_cafe_staff_role(_user_id uuid, _cafe_id uuid, _role public.app_role)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  return exists (
    select 1 from public.cafe_staff
    where user_id = _user_id and cafe_id = _cafe_id and role = _role and status = 'active'
  );
end $$;

-- has_role (plpgsql): user_roles must exist at CALL time only.
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  return exists (select 1 from public.user_roles where user_id = _user_id and role = _role);
end $$;

-- Per-action staff authorization matrix (single source of truth for the
-- order workflow). Carried verbatim from v1's final state.
create or replace function public.can_user_act_on(_user_id uuid, _cafe_id uuid, _action text)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare _role public.app_role;
begin
  if _user_id is null then return false; end if;
  if public.is_cafe_owner(_user_id, _cafe_id) then return true; end if;
  select cs.role into _role from public.cafe_staff cs
   where cs.user_id = _user_id and cs.cafe_id = _cafe_id and cs.status = 'active' limit 1;
  if _role is null then return false; end if;
  if _role = 'manager' then return true; end if;
  case _action
    when 'accept' then return _role in ('chef', 'runner')
          or (_role in ('cashier','waiter') and public.role_on_shift_count(_cafe_id,'chef') = 0);
    when 'prepare' then return _role = 'chef';
    when 'ready' then return _role = 'chef';
    when 'set_eta' then return _role = 'chef';
    when 'serve' then return _role in ('cashier','waiter')
          or (_role = 'chef' and public.role_on_shift_count(_cafe_id,'cashier') = 0
                              and public.role_on_shift_count(_cafe_id,'waiter') = 0);
    when 'complete' then return _role in ('cashier','waiter','runner')
          or (_role = 'chef' and public.role_on_shift_count(_cafe_id,'cashier') = 0
                              and public.role_on_shift_count(_cafe_id,'waiter') = 0);
    when 'payment' then return _role in ('cashier','runner')
          or (_role = 'waiter' and public.role_on_shift_count(_cafe_id,'cashier') = 0)
          or (_role = 'chef' and public.role_on_shift_count(_cafe_id,'cashier') = 0
                              and public.role_on_shift_count(_cafe_id,'waiter') = 0);
    when 'cancel' then return _role in ('cashier','waiter','chef','runner');
    else return false;
  end case;
end $$;

create or replace function public.owns_order(_user_id uuid, _order_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  return exists (select 1 from public.orders where id = _order_id and customer_user_id = _user_id);
end $$;

-- ─── Platform-law helpers ─────────────────────────────────────────────────

-- NULL-safe service-role detection — THE canonical guard. Replaces the three
-- incompatible hand-rolled idioms that caused three production incidents
-- (anon refund claims; edge-function payments silently rejected; both from
-- the same NULL-claim trap). With new-style publishable keys the JWT claim is
-- NULL, so we COALESCE onto current_setting('role', true), which PostgREST
-- always sets for browser-sourced calls.
create or replace function public.is_service_caller()
returns boolean
language plpgsql
stable
set search_path to 'public'
as $$
begin
  return coalesce(
    current_setting('request.jwt.claim.role', true),
    current_setting('role', true)
  ) = 'service_role';
end $$;

-- Service-role OR trusted internal session (pg_cron scheduler / DBA, where
-- PostgREST is not in the picture and role can be 'none'). Same admission
-- set as v1's otp_service_only / sweep guards.
create or replace function public.otp_service_only()
returns boolean
language plpgsql
stable
set search_path to 'public'
as $$
begin
  return coalesce(current_setting('role', true), 'none') in ('service_role', 'none');
end $$;

-- Brute-force limiter primitive. Checks failures in a window and, when the
-- caller is over the cap, RECORDS the blocked attempt and returns true —
-- the caller then returns its in-band error. Log-then-fail must never RAISE
-- (RAISE rolls back the INSERT — the v1 bug that made both the KDS and
-- staff-join limiters silently dead code).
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

-- Records one successful attempt (the evidence trail for successful joins
-- and pairings). Kept separate from _record_failed_attempt so callers log
-- exactly one row per attempt, success or failure.
create or replace function public._record_success_attempt(p_identifier text, p_cafe_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.kds_pairing_attempts (identifier, cafe_id, success)
  values (p_identifier, p_cafe_id, true);
end $$;

-- ─── Generic trigger helpers ──────────────────────────────────────────────

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path to 'public', 'extensions'
as $$
begin new.updated_at = now(); return new; end $$;

-- Quiet-hour slot check used by the booking slot generator.
create or replace function public._is_quiet_hour(_qh jsonb, _day_key text, _slot time without time zone)
returns boolean
language plpgsql
immutable
as $$
declare
  _range text;
  _start time;
  _end time;
begin
  if _qh is null then return false; end if;
  if not (_qh ? _day_key) then return false; end if;
  for _range in select jsonb_array_elements_text(_qh -> _day_key) loop
    _start := split_part(_range, '-', 1)::time;
    _end := split_part(_range, '-', 2)::time;
    if _slot >= _start and _slot < _end then return true; end if;
  end loop;
  return false;
end $$;

-- 6-digit table-session join code.
create or replace function public.gen_table_join_code()
returns text
language plpgsql
as $$
declare _code text;
begin
  _code := lpad((floor(random() * 1000000))::int::text, 6, '0');
  return _code;
end $$;

create or replace function public.get_site_url()
returns text
language plpgsql
set search_path to 'public'
as $$
declare site_url text;
begin
  site_url := current_setting('app.settings.site_url', true);
  if site_url is null or site_url = '' then site_url := 'http://localhost:8080'; end if;
  return site_url;
end $$;

-- notify pgrst to reload the schema cache after helper signature changes
notify pgrst, 'reload schema';

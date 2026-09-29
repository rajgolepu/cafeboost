-- ============================================================================
-- Backend v2 — Migration 02: profiles write-guard (close the F-2 landmine)
-- ============================================================================
-- Audit 2026-09-29 (exploit reproduced against the live schema):
--
--   PATCH /rest/v1/profiles?user_id=eq.<me>
--   {"role":"super_admin","cafe_id":"<a real cafe>"}     -> HTTP 200, persisted
--
-- The "Own profile" policy is FOR ALL with a WITH CHECK that constrains only
-- user_id, so a user could rewrite every other column on their own row. Both
-- `role` and `cafe_id` are authoritatively derived from `user_roles` /
-- server-side RPCs and MUST NOT be client-writable.
--
-- This migration adds a BEFORE UPDATE guard. It is deliberately
-- SECURITY INVOKER: PostgREST runs a direct client UPDATE as the `authenticated`
-- role, while every legitimate server-side writer (sync_profile_role_cache,
-- become_cafe_owner) is a SECURITY DEFINER function owned by postgres. Checking
-- current_user inside an INVOKER trigger therefore distinguishes the two
-- exactly — an INVOKER trigger would not, and a DEFINER one never would.
--
-- The role check is a VALUE check, not a caller check, so the cache trigger
-- keeps working: a client may only ever set role to the value user_roles
-- already implies, which makes any write a no-op. This also blocks the
-- "escape account teardown by demoting myself" trick that caused the incident
-- documented in 20260928000007_booking_column_lock_and_admin_owner.sql.
--
-- Confirmed safe: the app never writes these columns. Profile.tsx writes
-- full_name/phone/birthday/email; services/otp.ts writes full_name/email/
-- birthday. cafe_id is written only by become_cafe_owner.
-- ============================================================================

-- Authoritative role for a user, derived from the one source of truth.
-- SECURITY DEFINER so the guard can read user_roles without RLS interference.
create or replace function public._effective_profile_role(p_user uuid)
returns public.app_role
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when bool_or(role = 'super_admin') then 'super_admin'::public.app_role
    when bool_or(role = 'owner')        then 'owner'::public.app_role
    when bool_or(role = 'manager')      then 'manager'::public.app_role
    when bool_or(role = 'cashier')      then 'cashier'::public.app_role
    when bool_or(role = 'chef')         then 'chef'::public.app_role
    when bool_or(role = 'waiter')       then 'waiter'::public.app_role
    when bool_or(role = 'runner')       then 'runner'::public.app_role
    else 'customer'::public.app_role
  end
  from public.user_roles where user_id = p_user;
$$;

create or replace function public.guard_profile_self_write()
returns trigger
language plpgsql
-- SECURITY INVOKER on purpose: see header. current_user distinguishes a direct
-- PostgREST write (authenticated/anon) from a SECURITY DEFINER server write
-- (postgres) — a DEFINER trigger would report postgres for BOTH.
set search_path to 'public'
as $$
declare _trusted boolean;
begin
  _trusted := current_user not in ('anon', 'authenticated');

  -- user_id is the identity key of the row; it can never be reassigned.
  if new.user_id is distinct from old.user_id then
    raise exception 'user_id is immutable' using errcode = '42501';
  end if;

  if not _trusted then
    -- role mirrors user_roles. Anything else is a spoof attempt.
    if new.role is distinct from public._effective_profile_role(old.user_id) then
      raise exception 'role is server-managed and mirrors user_roles'
        using errcode = '42501';
    end if;

    -- cafe_id is a server-owned denormalised hint (last cafe the user joined
    -- or owns). Nothing in the client writes it.
    if new.cafe_id is distinct from old.cafe_id then
      raise exception 'cafe_id is server-managed'
        using errcode = '42501';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists trg_guard_profile_self_write on public.profiles;
create trigger trg_guard_profile_self_write
  before update on public.profiles
  for each row execute function public.guard_profile_self_write();

-- Crash-safety (20260905030000): PostgREST exposes every public function as an
-- RPC, and a role with NO proacl entry SEGFAULTS the bundled Postgres when it
-- executes one. _effective_profile_role is a single-argument function in the
-- public schema and IS callable, so it must carry an explicit grant. It is
-- read-only and leaks nothing (it returns the caller's own effective role).
grant execute on function public._effective_profile_role(uuid) to anon, authenticated;
grant execute on function public.guard_profile_self_write() to anon, authenticated;

notify pgrst, 'reload schema';

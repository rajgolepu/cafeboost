-- ═══════════════════════════════════════════════════════════════════════════
-- P0 SECURITY — close three pre-auth data leaks (audit 2026-09-27)
--
-- Found by live probing: with the public anon key (which ships in the app
-- bundle and is not a secret), an anonymous caller could invoke these and
-- receive platform-wide PII or a vault secret. Verified before the fix:
--
--   anon → admin_list_tombstones()
--        → [{"email":"victim@realcafe.in","phone":"+919876543210",
--            "was_role":"owner","deleted_at":"..."}]
--   anon → SELECT * FROM deleted_account_tombstones
--        → ERROR: permission denied   <-- RLS was correct; the RPC bypassed it
--
-- These are `SECURITY DEFINER`, so they step straight over the RLS that
-- correctly protects the underlying tables. Neither had ANY in-body check.
--
-- ── THE RULE THIS FILE MUST OBEY ───────────────────────────────────────────
-- A function whose ACL has NO entry for a role SEGFAULTS the whole Postgres
-- cluster on this Supabase build when that role executes it (one anonymous
-- request to /rest/v1/rpc/<name> takes down every connection). PostgREST
-- exposes every function in `public` as an RPC, so the crash-safe shape is:
--
--     GRANT EXECUTE ... TO anon, authenticated   <-- never REVOKE-only
--     + reject the caller INSIDE the body
--
-- Migration 26000005 briefly shipped the REVOKE-only shape and 26000014 had
-- to re-grant it. `_get_push_auth` is fixed the same way: grant stays, guard
-- goes in the body.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. admin_list_tombstones — deleted-account PII, pre-auth readable ──────
-- Shaped to match its sibling admin_list_users (same guard, same in-band
-- error) so the admin UI at /admin/privacy keeps working for a real
-- super_admin, who satisfies is_super_admin().
create or replace function public.admin_list_tombstones()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public, auth'
as $$
begin
  if auth.uid() is null or not public.is_super_admin(auth.uid()) then
    return jsonb_build_object('error', 'Admin access required');
  end if;

  return coalesce((
    select jsonb_agg(t order by t.deleted_at desc)
    from (
      select email, phone, was_role, deleted_at
      from public.deleted_account_tombstones
      order by deleted_at desc limit 200
    ) t
  ), '[]'::jsonb);
end $$;

-- ── 2. admin_list_privacy_requests — every user's DSAR, pre-auth readable ──
-- Same defect, same fix. `details` holds the customer's own free-text
-- description of their data request.
create or replace function public.admin_list_privacy_requests()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public, auth'
as $$
begin
  if auth.uid() is null or not public.is_super_admin(auth.uid()) then
    return jsonb_build_object('error', 'Admin access required');
  end if;

  return coalesce((
    select jsonb_agg(r order by r.created_at desc)
    from (
      select id, user_id, request_type, status, details, created_at, handled_at
      from public.privacy_requests
      order by created_at desc limit 200
    ) r
  ), '[]'::jsonb);
end $$;

-- ── 3. _get_push_auth — vault secret readable by anyone ────────────────────
-- Kept executable by anon/authenticated ON PURPOSE (see the rule above);
-- the body now refuses both browser roles and returns NULL, which every
-- caller already handles:
--   - the pg_net trigger functions bail with `if _key is null ... return new`
--   - _push_edge_url() callers bail the same way
-- So a denied read degrades to "push not configured" rather than an error,
-- and the trigger path (which runs as the definer, role = postgres) is
-- unaffected: its request.jwt.claim.role is service_role, 'none', or unset.
create or replace function public._get_push_auth()
returns text
language plpgsql
security definer
set search_path to 'public', 'vault'
as $$
declare
  _role text := coalesce(current_setting('request.jwt.claim.role', true), '');
  _key  text;
begin
  -- Refuse both browser roles. NULL-safe: an unset claim coalesces to ''
  -- and is allowed, so cron / DBA / trigger execution still works.
  if _role in ('anon', 'authenticated') then
    return null;
  end if;

  begin
    select decrypted_secret into _key
    from vault.decrypted_secrets
    where name = 'push_internal_secret' limit 1;
    if _key is not null and _key <> '' then return _key; end if;
  exception when others then null;
  end;

  -- Legacy fallback for projects that stored the service key instead.
  -- (send-push v2 does NOT default to the SR key — unset secret = internal
  -- push disabled; this lookup only reads a vault entry if one exists.)
  begin
    select decrypted_secret into _key
    from vault.decrypted_secrets
    where name = 'service_role_key' limit 1;
    if _key is not null and _key <> '' then return _key; end if;
  exception when others then null;
  end;

  return null;
end $$;

-- ── 4. Make the crash-safe ACL explicit and idempotent ───────────────────
-- Re-affirm the grant so this file can never be the reason the cluster
-- segfaults. Idempotent: granting an existing privilege is a no-op.
grant execute on function public.admin_list_tombstones()      to anon, authenticated;
grant execute on function public.admin_list_privacy_requests() to anon, authenticated;
grant execute on function public._get_push_auth()             to anon, authenticated;

comment on function public.admin_list_tombstones() is
  'Platform super-admin only. Returns deleted-account tombstones. In-band ''{"error":...}'' for non-admins (log-then-fail pattern).';
comment on function public.admin_list_privacy_requests() is
  'Platform super-admin only. Returns data-subject access requests. In-band ''{"error":...}'' for non-admins.';
comment on function public._get_push_auth() is
  'Internal push credential for DB triggers. Returns NULL for anon/authenticated callers. Deliberately GRANTed to anon to avoid the REVOKE-only cluster segfault; authorised in the body.';

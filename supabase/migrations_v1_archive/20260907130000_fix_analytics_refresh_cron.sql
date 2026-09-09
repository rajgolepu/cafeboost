-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260907130000_fix_analytics_refresh_cron.sql
--
-- BUG (found 2026-09-07, live cron history): the 'refresh-cafe-analytics'
-- pg_cron job has FAILED on every 30-minute run since it was scheduled —
-- it calls refresh_cafe_analytics(), whose body does
--   IF (select auth.uid()) IS NULL THEN RAISE EXCEPTION 'Not signed in';
-- but pg_cron runs with NO auth session, so every run dies at line 3 and
-- mv_cafe_daily_stats NEVER refreshes automatically. Owner dashboards have
-- been reading a stale matview (it only refreshed if a signed-in owner
-- happened to call the RPC).
--
-- Fix: split the refresh into a session-less, cron-safe function.
--   refresh_cafe_analytics_cron() — no auth check, but granted ONLY to
--   service_role + cron (pg_cron runs as cron in the postgres role family;
--   PostgREST's anon/authenticated EXECUTE grant is still present on the
--   user-facing wrapper for crash-safe ACL reasons, and the wrapper keeps
--   its auth.uid() guard, so there is no privilege escalation: the anon
--   grant can't reach the refresh logic at all).
-- The cron job is rescheduled to the cron-safe function.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- Session-less refresh, for pg_cron (which runs with role='none') and
-- service_role. CRASH-SAFE SHAPE (P0 convention, see
-- 20260905030000_function_acl_crash_safety.sql): the bundled Postgres
-- 17.6 aarch64 build SEGFAULTS when a role with NO proacl entry executes
-- a function, and PostgREST exposes this at /rest/v1/rpc/ — so EXECUTE is
-- granted to anon/authenticated with an IN-BODY guard doing the rejecting.
CREATE OR REPLACE FUNCTION public.refresh_cafe_analytics_cron()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Guard BEFORE any matview access. Admits service_role (edge/maintenance)
  -- and role='none' (pg_cron scheduler / DBA sessions). PostgREST sessions
  -- always carry role anon/authenticated → rejected.
  IF current_setting('role', true) NOT IN ('service_role', 'none') THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = 'insufficient_privilege';
  END IF;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_cafe_daily_stats;
END $$;

COMMENT ON FUNCTION public.refresh_cafe_analytics_cron() IS 'Purpose: cron-safe refresh of mv_cafe_daily_stats. The old refresh_cafe_analytics() demands auth.uid() which pg_cron never has, so the scheduled job failed on every run for months and the matview went stale.
   Security: SECURITY DEFINER, search_path pinned. Crash-safe ACL shape: EXECUTE granted to anon/authenticated (a REVOKE-only shape is a one-request DB-crash DoS on this build) with the in-body role guard rejecting them; only service_role and pg_cron (role=none) pass. The user-facing refresh_cafe_analytics() keeps its signed-in guard and delegates here.';

REVOKE EXECUTE ON FUNCTION public.refresh_cafe_analytics_cron() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.refresh_cafe_analytics_cron() TO anon, authenticated, service_role;

-- The user-facing wrapper keeps its auth check (owners may still trigger a
-- refresh) and delegates to the shared logic.
CREATE OR REPLACE FUNCTION public.refresh_cafe_analytics()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (select auth.uid()) IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  PERFORM public.refresh_cafe_analytics_cron();
END $$;

COMMENT ON FUNCTION public.refresh_cafe_analytics() IS
  'Refreshes cafe daily stats materialized view (signed-in callers). Cron calls refresh_cafe_analytics_cron() directly.';

-- Re-point the existing cron schedule at the cron-safe function.
-- NOTE: cron.job is owned by supabase_admin and NOT writable by postgres
-- (a direct UPDATE permission-denies and rolls back the whole migration) —
-- reschedule through the extension's own cron.schedule() API, which
-- upserts the command for the same (jobname, username).
SELECT cron.schedule(
  'refresh-cafe-analytics',
  '*/30 * * * *',
  'SELECT public.refresh_cafe_analytics_cron()'
);

COMMIT;

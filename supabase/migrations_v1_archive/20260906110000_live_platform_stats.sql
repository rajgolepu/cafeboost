-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260906110000_live_platform_stats.sql
--
-- The landing page's "live" stats were FROZEN in production: they read
-- platform_stats_cache (a materialized view) whose refresh job is a
-- pg_cron schedule — but the pg_cron background worker does not run on
-- this hosted project (extension installed, jobs registered, zero runs
-- ever; needs the dashboard toggle). Result: totalOrders stayed 0 while
-- real orders existed; "live" numbers were a stale lie.
--
-- Fix: get_public_platform_stats computes the counts live on every call.
-- These are 6 cheap counts on small tables behind an anonymous
-- landing-page RPC, and the numbers themselves are public marketing copy
-- shown on the landing page anyway — the snapshot (P2.5, "competitors
-- could probe growth per request") hid nothing that isn't already shown;
-- it just froze it. The MV + cron schedule stay in place: if the owner
-- ever enables the pg_cron worker the refresh simply resumes (harmless),
-- but the RPC no longer depends on it.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public.get_public_platform_stats()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Live counts every call: the pg_cron refresh never runs on hosted
  -- (worker disabled), so the MV snapshot is permanently stale. These are
  -- the same aggregates the landing page has always shown — no new data
  -- is exposed, it just stops being frozen.
  RETURN jsonb_build_object(
    'liveCafes', (SELECT COUNT(*) FROM public.cafes
      WHERE onboarding_completed = true AND accept_online_orders = true),
    'totalOrders', (SELECT COUNT(*) FROM public.orders),
    'completedOrders', (SELECT COUNT(*) FROM public.orders WHERE status = 'completed'),
    'totalUsers', (SELECT COUNT(*) FROM public.profiles),
    'distinctCities', (SELECT COUNT(DISTINCT city) FROM public.cafes WHERE city IS NOT NULL),
    'menuItems', (SELECT COUNT(*) FROM public.menu_items WHERE available = true)
  );
END $$;

-- Keep the crash-safe ACL shape (see 20260905030000): granted to anon
-- with the body returning only public aggregates.
GRANT EXECUTE ON FUNCTION public.get_public_platform_stats() TO anon, authenticated, service_role;

COMMIT;

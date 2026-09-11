-- ============================================================================
-- Backend v2 — Migration 17: auth guard on get_public_platform_stats
-- ============================================================================
-- get_public_platform_stats was callable by anon (no auth check in the body)
-- which let competitors probe live platform metrics: cafe count, total orders,
-- GMV, user count. The landing page only needs this for authenticated users
-- (owners, customers who are signed in) — the landing page itself can fall
-- back to zero/placeholder values for unauthenticated visitors.
--
-- Fix: add an auth.uid() check inside the body. The function stays granted
-- to anon (P0 crash-safety law — REVOKE from anon = cluster SEGFAULT on
-- bundled PG 17.6 aarch64). Anon callers get null instead of live data.
-- ============================================================================

create or replace function public.get_public_platform_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  -- Anon callers (unauthenticated landing page visitors) get null.
  -- The frontend falls back to zero/placeholder values gracefully.
  -- Authenticated users (owners, customers) see live stats.
  if auth.uid() is null then
    return null;
  end if;

  return jsonb_build_object(
    'liveCafes', (select count(*) from public.cafes
      where onboarding_completed = true and accept_online_orders = true),
    'totalOrders', (select count(*) from public.orders),
    'completedOrders', (select count(*) from public.orders where status = 'completed'),
    'totalUsers', (select count(*) from public.profiles),
    'distinctCities', (select count(distinct city) from public.cafes where city is not null),
    'menuItems', (select count(*) from public.menu_items where available = true)
  );
end $$;

notify pgrst, 'reload schema';

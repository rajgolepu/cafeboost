-- v2.23 — real platform analytics for logged-out visitors (2026-09-25)
--
-- Owner: "landing page not showing analytics perfectly for non-logged-in
-- users". Migration 17 made get_public_platform_stats return NULL for anon,
-- and the landing page fell back to zeros — the "X orders completed on
-- platform" hero counters read 0 for exactly the visitors we want to
-- convince.
--
-- The RPC returns five aggregate scalars (counts) with no PII and no
-- per-user rows; the landing page already shows cafe counts publicly via
-- cafes_safe. Showing the same aggregates to anon is safe and intended.
-- The DB-level rate/cost exposure is unchanged (a handful of indexed
-- count(*) calls per page view).

create or replace function public.get_public_platform_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public'
as $$
begin
  -- Aggregate-only counters (no PII) — intentionally available to anon so
  -- the public landing page shows live platform analytics.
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

comment on function public.get_public_platform_stats() is
  'Aggregate-only platform counters for the public landing page (anon-safe: scalar counts, no PII).';

notify pgrst, 'reload schema';

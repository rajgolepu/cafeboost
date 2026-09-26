-- Landing "Coffee lovers" must count CUSTOMERS, not every account.
-- totalUsers counted all profiles — the owner's own account inflated the
-- number (reported 2026-09-26: "2 cafelover in the landing page even i
-- created only one customer account"). Count role='customer' only.
create or replace function public.get_public_platform_stats()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select jsonb_build_object(
    'liveCafes', (select count(*) from public.cafes
      where onboarding_completed = true and accept_online_orders = true),
    'totalOrders', (select count(*) from public.orders),
    'completedOrders', (select count(*) from public.orders where status = 'completed'),
    'totalUsers', (select count(*) from public.profiles p
      join public.user_roles ur on ur.user_id = p.user_id and ur.role = 'customer'),
    'distinctCities', (select count(distinct city) from public.cafes where city is not null),
    'menuItems', (select count(*) from public.menu_items where available = true)
  );
$$;

comment on function public.get_public_platform_stats() is
  'Aggregate-only platform counters for the public landing page (anon-safe: scalar counts, no PII). Coffee lovers = customers only, not operator accounts.';

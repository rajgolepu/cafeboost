-- Public platform stats for the landing page.
-- Returns AGGREGATE counts only (no PII) so it's safe to expose
-- to anonymous visitors. SECURITY DEFINER bypasses RLS to count
-- across all cafes/orders/users, but the function intentionally
-- only returns scalar numbers — no cafe names, no user emails,
-- no order details.
CREATE OR REPLACE FUNCTION public.get_public_platform_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _live_cafes       int;
  _total_orders     int;
  _completed_orders int;
  _total_users      int;
  _distinct_cities  int;
  _menu_items       int;
BEGIN
  -- Live cafes = onboarded + accepting online orders.
  -- Mirrors the `cafes_safe` view's filter so the number matches
  -- what customers actually see in the app.
  SELECT COUNT(*)
    INTO _live_cafes
    FROM public.cafes
   WHERE onboarding_completed = true
     AND accept_online_orders = true;

  SELECT COUNT(*) INTO _total_orders     FROM public.orders;
  SELECT COUNT(*) INTO _completed_orders FROM public.orders WHERE status = 'completed';
  SELECT COUNT(*) INTO _total_users      FROM public.profiles;
  SELECT COUNT(DISTINCT city) INTO _distinct_cities
    FROM public.cafes
   WHERE city IS NOT NULL;
  SELECT COUNT(*) INTO _menu_items       FROM public.menu_items WHERE available = true;

  RETURN jsonb_build_object(
    'liveCafes',       _live_cafes,
    'totalOrders',     _total_orders,
    'completedOrders', _completed_orders,
    'totalUsers',      _total_users,
    'distinctCities',  _distinct_cities,
    'menuItems',       _menu_items
  );
END;
$function$;

-- Allow anon + authenticated roles to call the function.
-- The function itself only returns aggregate numbers, so this is
-- safe to expose publicly.
GRANT EXECUTE ON FUNCTION public.get_public_platform_stats() TO anon, authenticated;

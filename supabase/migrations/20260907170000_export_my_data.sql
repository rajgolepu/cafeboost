-- ═══════════════════════════════════════════════════════════════════════
-- export_my_data(): DPDP data-portability groundwork (Act s.11 read access).
-- Returns the customer's own profile + orders + items + bookings + loyalty
-- as one JSON blob so the /privacy page can offer a machine-readable
-- export, not just a screenshot of the UI.
--
-- Security: runs as SECURITY DEFINER (joins across cafes tables that RLS
-- would block for the customer role), but the caller is pinned to
-- auth.uid() — any caller can only ever export THEMSELVES.
-- Crash-safe shape per 20260905030000: GRANT to anon+authenticated and
-- reject in-body for non-user roles (never REVOKE-only — see the P0 note
-- in AGENTS.md; a role with no proacl entry segfaults the cluster).
-- ═══════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.export_my_data()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid UUID;
  _out JSONB;
BEGIN
  -- Crash-safe role guard: any role may CALL the function (proacl entry
  -- exists, so no cluster segfault), but only a real authenticated uid
  -- proceeds — service_role/anon/none get an in-band error instead.
  -- NOTE: check request.jwt.claim.role ONLY. current_setting('role')
  -- inside this SECURITY DEFINER function is the definer (postgres),
  -- not the caller — the refund NULL-guard bypass taught us to
  -- COALESCE, and here the claim is the single authoritative source
  -- PostgREST always sets for browser callers.
  IF COALESCE(current_setting('request.jwt.claim.role', true), '') NOT IN ('authenticated') THEN
    RETURN jsonb_build_object('error', 'Access denied');
  END IF;

  _uid := auth.uid();
  IF _uid IS NULL THEN
    RETURN jsonb_build_object('error', 'Not signed in');
  END IF;

  SELECT jsonb_build_object(
    'exported_at', now(),
    'profile', (SELECT row_to_json(p) FROM (
        SELECT user_id, role, full_name, phone, email, birthday, created_at, updated_at
        FROM public.profiles WHERE user_id = _uid
      ) p),
    'orders', COALESCE((SELECT jsonb_agg(row_to_json(o)) FROM (
        SELECT id, cafe_id, status, source, table_no, subtotal, tax_amount,
               total_amount, payment_status, payment_method, created_at
        FROM public.orders WHERE customer_user_id = _uid
        ORDER BY created_at DESC
      ) o), '[]'::jsonb),
    'order_items', COALESCE((SELECT jsonb_agg(row_to_json(oi)) FROM (
        SELECT oi.order_id, oi.name AS item_name, oi.quantity, oi.price
        FROM public.order_items oi
        JOIN public.orders o ON o.id = oi.order_id
        WHERE o.customer_user_id = _uid
      ) oi), '[]'::jsonb),
    'bookings', COALESCE((SELECT jsonb_agg(row_to_json(b)) FROM (
        SELECT id, cafe_id, booking_date, booking_time, persons, status, created_at
        FROM public.bookings WHERE customer_user_id = _uid
        ORDER BY created_at DESC
      ) b), '[]'::jsonb),
    'loyalty', COALESCE((SELECT jsonb_agg(row_to_json(lm)) FROM (
        SELECT lm.cafe_id, c.name AS cafe_name, lm.loyalty_points, lm.total_visits, lm.created_at
        FROM public.loyalty_memberships lm
        JOIN public.cafes c ON c.id = lm.cafe_id
        WHERE lm.customer_user_id = _uid
      ) lm), '[]'::jsonb)
  ) INTO _out;

  RETURN _out;
END;
$$;

GRANT EXECUTE ON FUNCTION public.export_my_data() TO anon, authenticated;

COMMENT ON FUNCTION public.export_my_data() IS
  'DPDP data-portability export: returns the calling customer''s own profile/orders/bookings/loyalty as JSON. Caller pinned to auth.uid(); crash-safe ACL per 20260905030000.';

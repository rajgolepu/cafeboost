-- ═══════════════════════════════════════════════════════════════════════════
-- v2.34 — cafes_safe was anonymously WRITABLE (P0, 2026-09-28)
--
-- Found by probing, not reading. `cafes_safe` is a plain view over `cafes`
-- with NO `security_invoker`, so it executes as its owner (postgres) and
-- therefore BYPASSES the RLS that correctly protects `cafes`. That part is
-- deliberate — it is the single public window onto the cafe directory, and
-- the customer-facing product (CafePublic, Discover, Book, cart context) is
-- built on it. Anon sees 0 rows on `cafes` directly; the directory only works
-- through this view.
--
-- The disaster was the GRANT. The view carried ALL of:
--     SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
-- to anon/authenticated. Postgres auto-updatable simple views are writable,
-- and because the view already bypasses RLS, every one of those grants was an
-- unauthenticated write to the `cafes` table. Proven live:
--
--     set role anon; update cafes_safe set online_payments_enabled = true
--       -> UPDATE 1     (flipped a tenant's payment switch)
--     set role anon; delete from cafes_safe where id = '<any cafe>'
--       -> DELETE 1     (destroyed the cafe row; ON DELETE CASCADE takes
--                         its orders, bookings and menu with it)
--
-- So: an anonymous visitor holding nothing but the publishable key — which
-- ships in the app bundle — could edit or delete any tenant on the platform.
--
-- Fix:
--   1. The directory view is SELECT-only.anon/authenticated get SELECT and
--      nothing else. Writes must go through RLS-checked `cafes` policies.
--   2. Drop `gstin` from the public view (a visitor could enumerate every
--      tenant's tax identifier). It moves behind get_cafe_invoice_details(),
--      gated on the caller having an order/booking there, or being staff.
--   3. Document WHY security_invoker is deliberately absent, so the next
--      maintainer does not "harden" it into security_invoker=on and silently
--      break every public page — and, more importantly, does not widen it again.
-- ═══════════════════════════════════════════════════════════════════════════

-- No dependent views (verified before dropping).
drop view if exists public.cafes_safe cascade;

create view public.cafes_safe as
select
  id, slug, name, email, phone, address, city, state, country, description,
  currency, timezone, opening_hours, slot_capacity, tax_rate,
  points_per_currency, accept_online_orders, accept_reservations,
  table_ordering_enabled, loyalty_enabled, sound_alerts_enabled,
  onboarding_completed, created_at, updated_at, razorpay_mode,
  kds_pairing_code_set_at, stuck_unaccepted_minutes, stuck_kitchen_minutes,
  stuck_ready_minutes, eta_presets,
  -- gstin intentionally REMOVED: see get_cafe_invoice_details(uuid)
  table_management_enabled, cash_drawer_enabled, booking_duration_minutes,
  no_show_grace_count, no_show_fee_inr, avg_visit_minutes,
  online_payments_enabled
from public.cafes;

-- ── READ-ONLY. This is the whole point of the migration. ──────────────────
revoke all on public.cafes_safe from public, anon, authenticated;
grant  select on public.cafes_safe to anon, authenticated;

comment on view public.cafes_safe is
  'READ-ONLY public directory view. Deliberately NOT security_invoker — it is the one public window onto cafes and the whole customer product depends on it, so it runs as owner and inherits no RLS. That is precisely why it must be SELECT-only: any write grant here is an unauthenticated write to cafes (P0, 2026-09-28). Deliberately excludes gstin — use get_cafe_invoice_details(uuid).';

-- ⚠ THE CASCADE ABOVE DROPS ANY POLICY THAT REFERENCES THIS VIEW.
-- Dropped here for real: "Public read menu" (created in 20260910000005 and
-- re-created after the same cascade in 20260910000015) depends on
-- cafes_safe, so `drop view ... cascade` silently deleted it and the
-- customer menu rendered "No Menu Items Yet" for every cafe — the entire
-- ordering flow, broken by a migration that was only meant to tighten a
-- grant. Re-create it identically, anchored on the new view.
--
-- Anyone changing this view in future MUST re-create this policy and verify
-- a customer can still read the menu.
create policy "Public read menu" on public.menu_items
  for select using (
    exists (
      select 1 from public.cafes_safe cs
      where cs.id = menu_items.cafe_id and cs.onboarding_completed = true
    )
  );

-- The invoice identity, gated on a real relationship with the cafe.
create or replace function public.get_cafe_invoice_details(_cafe_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  _c record;
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'Not signed in');
  end if;

  -- Owner, active staff, or a customer who has an order/booking there.
  -- Anything else gets nothing — not even a hint that the cafe exists.
  if not (
       public.is_cafe_owner(auth.uid(), _cafe_id)
    or public.is_active_cafe_staff(auth.uid(), _cafe_id)
    or exists (select 1 from public.orders o
                where o.cafe_id = _cafe_id and o.customer_user_id = auth.uid())
    or exists (select 1 from public.bookings b
                where b.cafe_id = _cafe_id and b.customer_user_id = auth.uid())
  ) then
    return jsonb_build_object('error', 'Not authorised');
  end if;

  select name, address, city, state, phone, email, currency, tax_rate, gstin
    into _c
  from public.cafes where id = _cafe_id;
  if not found then return jsonb_build_object('error', 'Cafe not found'); end if;

  return jsonb_build_object(
    'name', _c.name, 'address', _c.address, 'city', _c.city, 'state', _c.state,
    'phone', _c.phone, 'email', _c.email, 'currency', _c.currency,
    'tax_rate', _c.tax_rate, 'gstin', _c.gstin
  );
end $$;

comment on function public.get_cafe_invoice_details(uuid) is
  'Cafe identity for a GST invoice (incl. gstin). Only to the owner, active staff, or a customer with an order/booking at that cafe. Replaces reading gstin off the public directory view.';

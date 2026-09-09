-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260902020000_gate_public_menu_on_onboarding.sql
--
-- B8: menu_items had "Public read menu" USING (true) — anyone anonymous
-- could read the full menu of a cafe that never onboarded (or is mid-setup),
-- contradicting the cafes-side rule ("Anyone can view onboarded cafes") and
-- the project principle that gating lives in the DB, not the UI. Found by
-- src/test/integration/product-audit.test.ts.
--
-- The public menu read now requires the cafe to be onboarded — the same
-- condition that makes the cafe visible in Discover / CafePublic at all.
-- Owners keep full access via "Owner manage menu".
--
-- Also grants anon SELECT on cafes: the new policy (and several existing
-- policies) evaluate an EXISTS subquery on cafes; without the grant anon
-- gets "permission denied" instead of an empty result. Safe: the cafes RLS
-- already restricts every anon-visible row to onboarded cafes.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

DROP POLICY IF EXISTS "Public read menu" ON public.menu_items;
CREATE POLICY "Public read menu"
  ON public.menu_items
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.cafes c
      WHERE c.id = menu_items.cafe_id AND c.onboarding_completed = true
    )
  );

GRANT SELECT ON public.cafes TO anon;

COMMIT;

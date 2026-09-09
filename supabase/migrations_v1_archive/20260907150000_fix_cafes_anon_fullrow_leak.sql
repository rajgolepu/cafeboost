-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260907150000_fix_cafes_anon_fullrow_leak.sql
--
-- SECURITY FIX (2026-09-07 audit): the "Anyone can view onboarded cafes"
-- SELECT policy on the RAW cafes table exposed EVERY column to any
-- anonymous visitor — including kds_pairing_code (lets a rogue device pair
-- to the owner's kitchen display), owner_user_id, and owner email/phone.
-- Verified live: with a pairing code set, anon could SELECT
-- kds_pairing_code, kds_pairing_code_set_at, owner_user_id directly.
--
-- Why the policy existed (20260624000001): "so cafes_safe works for anon".
-- That was never true — cafes_safe has no security_invoker reloption, so
-- the view executes with its OWNER's permissions and bypasses cafes RLS
-- entirely (re-verified live: with the policy dropped, anon still reads
-- cafes_safe fine, and the raw table returns zero rows).
--
-- The app's public surfaces already read cafes_safe (51 call sites). The
-- raw-table reads in the client are all owner-authenticated paths covered
-- by the "Owner manage own cafe" policy. Owner/super-admin read paths are
-- untouched.
--
-- After this migration, anon sees: cafes_safe (curated public columns)
-- only. Nothing else changes.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

DROP POLICY IF EXISTS "Anyone can view onboarded cafes" ON public.cafes;

-- The drop breaks ONE anon-relevant coupling: menu_items' "Public read
-- menu" policy does EXISTS (... FROM cafes c WHERE c.onboarding_completed)
-- and RLS policy subqueries execute with the CALLER's role — with the
-- cafes row now invisible to anon/authenticated customers, public menus
-- would vanish. Re-anchor that policy on cafes_safe, which is owned by
-- postgres (no security_invoker) so its rows are visible to every role —
-- exactly the public-menu semantics intended. Verified: anon + customer
-- roles see onboarded menus again; owner/staff policies on cafes (which
-- only need the OWNER's own row, visible via "Owner manage own cafe")
-- are unaffected.
DROP POLICY IF EXISTS "Public read menu" ON public.menu_items;
CREATE POLICY "Public read menu"
  ON public.menu_items
  FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.cafes_safe cs
                  WHERE cs.id = menu_items.cafe_id
                    AND cs.onboarding_completed = true));

COMMIT;

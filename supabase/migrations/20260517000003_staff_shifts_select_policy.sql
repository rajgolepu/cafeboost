-- ═══════════════════════════════════════════════════════
-- Migration: Add SELECT policy for staff_shifts
-- Domain: staff
-- Depends on: 20260516000008_staff.sql
-- Description: staff_shifts had INSERT + UPDATE policies but NO SELECT.
--              useStaffCafe queries staff_shifts to check for open shifts,
--              so RLS silently blocked the query → has_open_shift always false
--              → isCheckedIn always false → orders query never enabled.
-- Author: Claude
-- Date: 2026-05-17
-- ═══════════════════════════════════════════════════════

-- Staff can read their own shifts
CREATE POLICY shifts_self_read ON public.staff_shifts
  FOR SELECT USING ((select auth.uid()) = user_id);

COMMENT ON POLICY shifts_self_read ON public.staff_shifts IS
  'Who: staff member. Why: useStaffCafe needs to check for open shifts. When: user_id matches auth.uid().';

-- Cafe owners can read their cafe's staff shifts
CREATE POLICY shifts_owner_read ON public.staff_shifts
  FOR SELECT USING (public.is_cafe_owner((select auth.uid()), cafe_id));

COMMENT ON POLICY shifts_owner_read ON public.staff_shifts IS
  'Who: cafe owner. Why: owner needs to view staff shift history. When: user owns the cafe.';

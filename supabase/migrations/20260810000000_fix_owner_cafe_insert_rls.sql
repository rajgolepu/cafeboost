-- Fix: owner cannot create a cafe after signup (RLS blocks INSERT on cafes).
--
-- Root cause: the RLS consolidation migrations (20260519201000_consolidate_rls_policies
-- and 20260520000000_critical_security_fixes) replaced the cafes policies but dropped
-- the owner INSERT policy that baseline.sql had created
-- (cafes_owner_insert: WITH CHECK (auth.uid() = owner_user_id)).
-- Result: supabase.from('cafes').insert({ owner_user_id }) from the browser returns
-- 403 "new row violates row-level security policy" and OwnerAuth.tsx falls back to
-- "Account created! Please try creating your cafe again." — owner onboarding is dead.
--
-- Fix: restore the owner INSERT policy (and a matching cafe_subscriptions owner
-- INSERT policy for consistency; the AFTER-INSERT trigger is SECURITY DEFINER so it
-- already works, but the policy keeps direct owner writes consistent).

CREATE POLICY cafes_owner_insert ON public.cafes
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = owner_user_id);

-- Allow an owner (or super admin) to insert their own cafe's subscription row.
-- The default-subscription trigger is SECURITY DEFINER and unaffected, but this
-- keeps the table's RLS contract complete for direct client writes.
DROP POLICY IF EXISTS cafe_subscriptions_owner_insert ON public.cafe_subscriptions;
CREATE POLICY cafe_subscriptions_owner_insert ON public.cafe_subscriptions
  FOR INSERT TO authenticated
  WITH CHECK (
    cafe_id IN (select id from public.cafes where owner_user_id = (select auth.uid()))
    OR is_super_admin()
  );

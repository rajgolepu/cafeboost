-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519192000_fix_auth_rls_initplan.sql
--
-- Fixes auth_rls_initplan performance warnings.
--
-- Problem: When RLS policies use auth.uid() or auth.role() directly,
-- Postgres evaluates them per-row (volatile function call). Wrapping in
-- (SELECT auth.uid()) makes Postgres evaluate once and cache the result
-- for the entire query (InitPlan optimization).
--
-- This migration drops and recreates all affected policies with the
-- optimized pattern. We enumerate them explicitly for safety.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─── profiles ───
DROP POLICY IF EXISTS "Users read own profile" ON public.profiles;
CREATE POLICY "Users read own profile" ON public.profiles
  FOR SELECT USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;
CREATE POLICY "Users update own profile" ON public.profiles
  FOR UPDATE USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Owner read cafe customers" ON public.profiles;
CREATE POLICY "Owner read cafe customers" ON public.profiles
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.owner_user_id = (SELECT auth.uid())
      AND EXISTS (SELECT 1 FROM public.orders o WHERE o.cafe_id = c.id AND o.customer_user_id = profiles.user_id))
  );

-- ─── orders ───
DROP POLICY IF EXISTS "Customer read own orders" ON public.orders;
CREATE POLICY "Customer read own orders" ON public.orders
  FOR SELECT USING (customer_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Customer insert orders" ON public.orders;
CREATE POLICY "Customer insert orders" ON public.orders
  FOR INSERT WITH CHECK (customer_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Staff read cafe orders" ON public.orders;
CREATE POLICY "Staff read cafe orders" ON public.orders
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = orders.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = orders.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  );

DROP POLICY IF EXISTS "Staff update cafe orders" ON public.orders;
CREATE POLICY "Staff update cafe orders" ON public.orders
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = orders.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = orders.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  );

-- ─── order_items ───
DROP POLICY IF EXISTS "Read order items via order" ON public.order_items;
CREATE POLICY "Read order items via order" ON public.order_items
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_items.order_id
      AND (o.customer_user_id = (SELECT auth.uid())
        OR EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = o.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
        OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = o.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
      ))
  );

-- ─── bookings ───
DROP POLICY IF EXISTS "Customer read own bookings" ON public.bookings;
CREATE POLICY "Customer read own bookings" ON public.bookings
  FOR SELECT USING (customer_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Customer insert bookings" ON public.bookings;
CREATE POLICY "Customer insert bookings" ON public.bookings
  FOR INSERT WITH CHECK (customer_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Customer update own bookings" ON public.bookings;
CREATE POLICY "Customer update own bookings" ON public.bookings
  FOR UPDATE USING (customer_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Staff read cafe bookings" ON public.bookings;
CREATE POLICY "Staff read cafe bookings" ON public.bookings
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = bookings.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = bookings.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  );

DROP POLICY IF EXISTS "Staff update cafe bookings" ON public.bookings;
CREATE POLICY "Staff update cafe bookings" ON public.bookings
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = bookings.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = bookings.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  );

-- ─── menu_items ───
DROP POLICY IF EXISTS "Public read available menu items" ON public.menu_items;
CREATE POLICY "Public read available menu items" ON public.menu_items
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "Owner manage menu items" ON public.menu_items;
CREATE POLICY "Owner manage menu items" ON public.menu_items
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = menu_items.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = menu_items.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
  );

-- ─── cafe_staff ───
DROP POLICY IF EXISTS "Staff read own record" ON public.cafe_staff;
CREATE POLICY "Staff read own record" ON public.cafe_staff
  FOR SELECT USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Owner manage staff" ON public.cafe_staff;
CREATE POLICY "Owner manage staff" ON public.cafe_staff
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cafe_staff.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cafe_staff.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
  );

-- ─── notifications ───
DROP POLICY IF EXISTS "Owner read notifications" ON public.notifications;
CREATE POLICY "Owner read notifications" ON public.notifications
  FOR SELECT USING (owner_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Owner update notifications" ON public.notifications;
CREATE POLICY "Owner update notifications" ON public.notifications
  FOR UPDATE USING (owner_user_id = (SELECT auth.uid()));

-- ─── payment_attempts ───
DROP POLICY IF EXISTS "Owner read payment attempts" ON public.payment_attempts;
CREATE POLICY "Owner read payment attempts" ON public.payment_attempts
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = payment_attempts.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
  );

-- ─── push_subscriptions (already optimized in 20260518180000 but re-state) ───
DROP POLICY IF EXISTS "Self read push subs" ON public.push_subscriptions;
CREATE POLICY "Self read push subs" ON public.push_subscriptions
  FOR SELECT USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Self insert push subs" ON public.push_subscriptions;
CREATE POLICY "Self insert push subs" ON public.push_subscriptions
  FOR INSERT WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Self delete push subs" ON public.push_subscriptions;
CREATE POLICY "Self delete push subs" ON public.push_subscriptions
  FOR DELETE USING (user_id = (SELECT auth.uid()));

-- ─── user_roles ───
DROP POLICY IF EXISTS "Users read own roles" ON public.user_roles;
CREATE POLICY "Users read own roles" ON public.user_roles
  FOR SELECT USING (user_id = (SELECT auth.uid()));

-- ─── customer_favorites ───
DROP POLICY IF EXISTS "Customer read own favorites" ON public.customer_favorites;
CREATE POLICY "Customer read own favorites" ON public.customer_favorites
  FOR SELECT USING (customer_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Customer manage favorites" ON public.customer_favorites;
CREATE POLICY "Customer manage favorites" ON public.customer_favorites
  FOR ALL USING (customer_user_id = (SELECT auth.uid()))
  WITH CHECK (customer_user_id = (SELECT auth.uid()));

-- ─── staff_shifts ───
DROP POLICY IF EXISTS "Staff read own shifts" ON public.staff_shifts;
CREATE POLICY "Staff read own shifts" ON public.staff_shifts
  FOR SELECT USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Owner read cafe shifts" ON public.staff_shifts;
CREATE POLICY "Owner read cafe shifts" ON public.staff_shifts
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = staff_shifts.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
  );

-- ─── staff_breaks ───
DROP POLICY IF EXISTS "Staff read own breaks" ON public.staff_breaks;
CREATE POLICY "Staff read own breaks" ON public.staff_breaks
  FOR SELECT USING (user_id = (SELECT auth.uid()));

-- ─── tables ───
DROP POLICY IF EXISTS "Owner manage tables" ON public.tables;
CREATE POLICY "Owner manage tables" ON public.tables
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = tables.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = tables.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "Public read tables" ON public.tables;
CREATE POLICY "Public read tables" ON public.tables
  FOR SELECT USING (true);

-- ─── customer_feedback ───
DROP POLICY IF EXISTS "Customer read own feedback" ON public.customer_feedback;
CREATE POLICY "Customer read own feedback" ON public.customer_feedback
  FOR SELECT USING (customer_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Customer insert feedback" ON public.customer_feedback;
CREATE POLICY "Customer insert feedback" ON public.customer_feedback
  FOR INSERT WITH CHECK (customer_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Owner read cafe feedback" ON public.customer_feedback;
CREATE POLICY "Owner read cafe feedback" ON public.customer_feedback
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = customer_feedback.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
  );

-- ─── cash_collections ───
DROP POLICY IF EXISTS "Staff read cafe cash" ON public.cash_collections;
CREATE POLICY "Staff read cafe cash" ON public.cash_collections
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cash_collections.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = cash_collections.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  );

-- ─── cash_drawer_transactions ───
DROP POLICY IF EXISTS "Staff read drawer txns" ON public.cash_drawer_transactions;
CREATE POLICY "Staff read drawer txns" ON public.cash_drawer_transactions
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cash_drawer_transactions.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = cash_drawer_transactions.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  );

COMMIT;

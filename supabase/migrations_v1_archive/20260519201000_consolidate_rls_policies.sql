-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519201000_consolidate_rls_policies.sql
--
-- Problem: Multiple migrations have added policies with different names
-- to the same tables, causing 246 multiple_permissive_policies warnings.
-- This migration drops ALL policies on affected tables and recreates a
-- single clean set using (SELECT auth.uid()) for InitPlan optimization.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- Helper: drop all policies on a table
DO $$
DECLARE
  tbl TEXT;
  pol RECORD;
  tables TEXT[] := ARRAY[
    'profiles','orders','order_items','bookings','menu_items','cafe_staff',
    'notifications','payment_attempts','push_subscriptions','user_roles',
    'customer_favorites','staff_shifts','staff_breaks','tables',
    'customer_feedback','cash_collections','cash_drawer_transactions',
    'cafe_subscriptions','billing_events','subscription_plans',
    'customer_visits','loyalty_memberships','loyalty_transactions',
    'loyalty_rewards','reward_redemptions','cafes'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    FOR pol IN
      SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = tbl
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, tbl);
    END LOOP;
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════════
-- Now recreate ONE clean policy set per table.
-- Pattern: (SELECT auth.uid()) for InitPlan optimization.
-- ═══════════════════════════════════════════════════════════════════════

-- ─── cafes ───
CREATE POLICY "Owner manage own cafe" ON public.cafes
  FOR ALL USING (owner_user_id = (SELECT auth.uid()))
  WITH CHECK (owner_user_id = (SELECT auth.uid()));
CREATE POLICY "Public read onboarded cafes" ON public.cafes
  FOR SELECT USING (onboarding_completed = true);
CREATE POLICY "Super admin all cafes" ON public.cafes
  FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

-- ─── profiles ───
CREATE POLICY "Own profile" ON public.profiles
  FOR ALL USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY "Cafe owner reads customers" ON public.profiles
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.owner_user_id = (SELECT auth.uid())
      AND EXISTS (SELECT 1 FROM public.orders o WHERE o.cafe_id = c.id AND o.customer_user_id = profiles.user_id))
  );
CREATE POLICY "Super admin profiles" ON public.profiles
  FOR SELECT USING (public.is_super_admin());

-- ─── orders ───
CREATE POLICY "Customer own orders" ON public.orders
  FOR SELECT USING (customer_user_id = (SELECT auth.uid()));
CREATE POLICY "Customer place orders" ON public.orders
  FOR INSERT WITH CHECK (customer_user_id = (SELECT auth.uid()));
CREATE POLICY "Cafe staff orders" ON public.orders
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = orders.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = orders.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = orders.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = orders.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  );

-- ─── order_items ───
CREATE POLICY "Via order access" ON public.order_items
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_items.order_id
      AND (o.customer_user_id = (SELECT auth.uid())
        OR EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = o.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
        OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = o.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')))
  );

-- ─── bookings ───
CREATE POLICY "Customer own bookings" ON public.bookings
  FOR ALL USING (customer_user_id = (SELECT auth.uid())) WITH CHECK (customer_user_id = (SELECT auth.uid()));
CREATE POLICY "Cafe staff bookings" ON public.bookings
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = bookings.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = bookings.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = bookings.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
  );

-- ─── menu_items ───
CREATE POLICY "Public read menu" ON public.menu_items FOR SELECT USING (true);
CREATE POLICY "Owner manage menu" ON public.menu_items
  FOR ALL USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = menu_items.cafe_id AND c.owner_user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = menu_items.cafe_id AND c.owner_user_id = (SELECT auth.uid())));

-- ─── cafe_staff ───
CREATE POLICY "Own record" ON public.cafe_staff
  FOR SELECT USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Owner manage" ON public.cafe_staff
  FOR ALL USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cafe_staff.cafe_id AND c.owner_user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cafe_staff.cafe_id AND c.owner_user_id = (SELECT auth.uid())));

-- ─── notifications ───
CREATE POLICY "Owner notifications" ON public.notifications
  FOR ALL USING (owner_user_id = (SELECT auth.uid())) WITH CHECK (owner_user_id = (SELECT auth.uid()));

-- ─── payment_attempts ───
CREATE POLICY "Cafe owner reads" ON public.payment_attempts
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = payment_attempts.cafe_id AND c.owner_user_id = (SELECT auth.uid())));

-- ─── push_subscriptions ───
CREATE POLICY "Own push subs" ON public.push_subscriptions
  FOR ALL USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY "Super admin push" ON public.push_subscriptions
  FOR SELECT USING (public.is_super_admin());

-- ─── user_roles ───
CREATE POLICY "Own roles" ON public.user_roles
  FOR SELECT USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Super admin roles" ON public.user_roles
  FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

-- ─── customer_favorites ───
CREATE POLICY "Own favorites" ON public.customer_favorites
  FOR ALL USING (customer_id = (SELECT auth.uid())) WITH CHECK (customer_id = (SELECT auth.uid()));

-- ─── staff_shifts ───
CREATE POLICY "Own shifts" ON public.staff_shifts
  FOR ALL USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY "Owner reads shifts" ON public.staff_shifts
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = staff_shifts.cafe_id AND c.owner_user_id = (SELECT auth.uid())));

-- ─── staff_breaks ───
CREATE POLICY "Own breaks" ON public.staff_breaks
  FOR ALL USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));

-- ─── tables ───
CREATE POLICY "Public read" ON public.tables FOR SELECT USING (true);
CREATE POLICY "Owner manage" ON public.tables
  FOR ALL USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = tables.cafe_id AND c.owner_user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = tables.cafe_id AND c.owner_user_id = (SELECT auth.uid())));

-- ─── customer_feedback ───
CREATE POLICY "Own feedback" ON public.customer_feedback
  FOR ALL USING (customer_id = (SELECT auth.uid())) WITH CHECK (customer_id = (SELECT auth.uid()));
CREATE POLICY "Owner reads feedback" ON public.customer_feedback
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = customer_feedback.cafe_id AND c.owner_user_id = (SELECT auth.uid())));

-- ─── cash_collections ───
CREATE POLICY "Cafe access" ON public.cash_collections
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cash_collections.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = cash_collections.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cash_collections.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = cash_collections.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  );

-- ─── cash_drawer_transactions ───
CREATE POLICY "Cafe access" ON public.cash_drawer_transactions
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cash_drawer_transactions.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = cash_drawer_transactions.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cash_drawer_transactions.cafe_id AND c.owner_user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.cafe_staff cs WHERE cs.cafe_id = cash_drawer_transactions.cafe_id AND cs.user_id = (SELECT auth.uid()) AND cs.status = 'active')
  );

-- ─── cafe_subscriptions ───
CREATE POLICY "Owner reads own" ON public.cafe_subscriptions
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = cafe_subscriptions.cafe_id AND c.owner_user_id = (SELECT auth.uid())));
CREATE POLICY "Super admin all" ON public.cafe_subscriptions
  FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

-- ─── billing_events ───
CREATE POLICY "Owner reads own" ON public.billing_events
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = billing_events.cafe_id AND c.owner_user_id = (SELECT auth.uid())));
CREATE POLICY "Super admin reads" ON public.billing_events
  FOR SELECT USING (public.is_super_admin());

-- ─── subscription_plans ───
CREATE POLICY "Public read active" ON public.subscription_plans
  FOR SELECT USING (is_active = true);
CREATE POLICY "Super admin manage" ON public.subscription_plans
  FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

-- ─── customer_visits ───
CREATE POLICY "Owner reads" ON public.customer_visits
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = customer_visits.cafe_id AND c.owner_user_id = (SELECT auth.uid())));

-- ─── loyalty_memberships ───
CREATE POLICY "Customer own" ON public.loyalty_memberships
  FOR SELECT USING (customer_user_id = (SELECT auth.uid()));
CREATE POLICY "Owner reads" ON public.loyalty_memberships
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = loyalty_memberships.cafe_id AND c.owner_user_id = (SELECT auth.uid())));

-- ─── loyalty_transactions ───
CREATE POLICY "Customer own" ON public.loyalty_transactions
  FOR SELECT USING (customer_user_id = (SELECT auth.uid()));
CREATE POLICY "Owner reads" ON public.loyalty_transactions
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = loyalty_transactions.cafe_id AND c.owner_user_id = (SELECT auth.uid())));

-- ─── loyalty_rewards ───
CREATE POLICY "Public read active" ON public.loyalty_rewards
  FOR SELECT USING (active = true);
CREATE POLICY "Owner manage" ON public.loyalty_rewards
  FOR ALL USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = loyalty_rewards.cafe_id AND c.owner_user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = loyalty_rewards.cafe_id AND c.owner_user_id = (SELECT auth.uid())));

-- ─── reward_redemptions ───
CREATE POLICY "Customer own" ON public.reward_redemptions
  FOR ALL USING (customer_user_id = (SELECT auth.uid())) WITH CHECK (customer_user_id = (SELECT auth.uid()));
CREATE POLICY "Owner reads" ON public.reward_redemptions
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = reward_redemptions.cafe_id AND c.owner_user_id = (SELECT auth.uid())));

COMMIT;

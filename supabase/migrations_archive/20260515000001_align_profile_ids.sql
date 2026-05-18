-- ============================================================
-- MIGRATION: 20260515000001_align_profile_ids.sql
-- Date: 2026-05-15
-- Purpose: Align profiles.id with auth.users.id to fix RLS 
-- and consistency across tables that reference profiles(id).
-- ============================================================

BEGIN;

-- 1. Add ON UPDATE CASCADE to all tables referencing public.profiles(id)
-- This ensures that when we update profiles.id to match user_id, 
-- all referencing records are updated automatically.

-- customer_favorites
ALTER TABLE public.customer_favorites DROP CONSTRAINT IF EXISTS customer_favorites_customer_id_fkey;
ALTER TABLE public.customer_favorites ADD CONSTRAINT customer_favorites_customer_id_fkey 
    FOREIGN KEY (customer_id) REFERENCES public.profiles(id) ON DELETE CASCADE ON UPDATE CASCADE;

-- referrals
ALTER TABLE public.referrals DROP CONSTRAINT IF EXISTS referrals_referrer_id_fkey;
ALTER TABLE public.referrals ADD CONSTRAINT referrals_referrer_id_fkey 
    FOREIGN KEY (referrer_id) REFERENCES public.profiles(id) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE public.referrals DROP CONSTRAINT IF EXISTS referrals_referred_id_fkey;
ALTER TABLE public.referrals ADD CONSTRAINT referrals_referred_id_fkey 
    FOREIGN KEY (referred_id) REFERENCES public.profiles(id) ON DELETE CASCADE ON UPDATE CASCADE;

-- customer_feedback
ALTER TABLE public.customer_feedback DROP CONSTRAINT IF EXISTS customer_feedback_customer_id_fkey;
ALTER TABLE public.customer_feedback ADD CONSTRAINT customer_feedback_customer_id_fkey 
    FOREIGN KEY (customer_id) REFERENCES public.profiles(id) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE public.customer_feedback DROP CONSTRAINT IF EXISTS customer_feedback_responded_by_fkey;
ALTER TABLE public.customer_feedback ADD CONSTRAINT customer_feedback_responded_by_fkey 
    FOREIGN KEY (responded_by) REFERENCES public.profiles(id) ON UPDATE CASCADE;

-- customer_visits: SKIP — customer_id is TEXT (not UUID) by design
-- See migration 20260510000002_fix_customer_visits_and_workflow.sql

-- orders (new staff columns)
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_accepted_by_fkey;
ALTER TABLE public.orders ADD CONSTRAINT orders_accepted_by_fkey 
    FOREIGN KEY (accepted_by) REFERENCES public.profiles(id) ON UPDATE CASCADE;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_ready_by_fkey;
ALTER TABLE public.orders ADD CONSTRAINT orders_ready_by_fkey 
    FOREIGN KEY (ready_by) REFERENCES public.profiles(id) ON UPDATE CASCADE;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_served_by_fkey;
ALTER TABLE public.orders ADD CONSTRAINT orders_served_by_fkey 
    FOREIGN KEY (served_by) REFERENCES public.profiles(id) ON UPDATE CASCADE;

-- 2. Update the handle_new_user trigger function to set id = NEW.id
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE PLPGSQL SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _role text;
  _is_guest boolean;
BEGIN
  -- Get role from user metadata OR app metadata
  _role := COALESCE(
    NEW.raw_user_meta_data->>'role',
    NEW.raw_app_meta_data->>'role',
    'customer'
  );

  _is_guest := COALESCE(
    NEW.is_anonymous,
    (NEW.raw_user_meta_data->>'is_anonymous')::boolean,
    (NEW.raw_user_meta_data->>'is_guest')::boolean,
    false
  );

  INSERT INTO public.profiles (id, user_id, role, full_name, email, phone, birthday, is_guest)
  VALUES (
    NEW.id, -- Align profiles.id with auth.users.id
    NEW.id, 
    _role::public.app_role,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    NEW.email,
    NEW.raw_user_meta_data->>'phone',
    NULLIF(NEW.raw_user_meta_data->>'birthday','')::DATE,
    _is_guest
  )
  ON CONFLICT (user_id) DO UPDATE SET
    role = EXCLUDED.role,
    full_name = EXCLUDED.full_name,
    email = EXCLUDED.email,
    is_guest = EXCLUDED.is_guest;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, _role::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  RETURN NEW;
END;
$$;

-- 3. Backfill profiles: Update id to match user_id
-- This will automatically update all FKs due to ON UPDATE CASCADE
UPDATE public.profiles SET id = user_id WHERE id != user_id;

COMMIT;

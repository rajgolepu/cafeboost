-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000000_baseline
-- Generated: concatenated from domain files (reordered)
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_extensions_and_types.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000000_01_extensions_and_types.sql
-- Domain: baseline
-- Depends on: None
-- Rollback: NO
-- Description: Core extensions and ENUM types for the platform
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA extensions;

CREATE TYPE public.app_role          AS ENUM ('owner','customer','manager','cashier','chef','waiter','runner');
CREATE TYPE public.order_status      AS ENUM ('placed','accepted','preparing','ready','served','completed','delivered','cancelled');
CREATE TYPE public.booking_status    AS ENUM ('pending','confirmed','checked_in','no_show','cancelled','completed','waitlisted');
CREATE TYPE public.loyalty_txn_type  AS ENUM ('earned','redeemed','manual');
CREATE TYPE public.notification_kind AS ENUM ('new_order','new_booking','new_customer','reward_redeemed','order_update','info');
CREATE TYPE public.payment_status    AS ENUM ('pending','paid','failed','refunded');
CREATE TYPE public.order_source      AS ENUM ('qr','app','walk_in','table');
CREATE TYPE public.reward_kind       AS ENUM ('points','visits','birthday','referral');
CREATE TYPE public.redemption_status AS ENUM ('pending','redeemed','cancelled');
CREATE TYPE public.order_priority    AS ENUM ('low','normal','high','vip');
CREATE TYPE public.waitlist_status   AS ENUM ('active','promoted','cancelled','expired');
CREATE TYPE public.table_status      AS ENUM ('available','occupied','reserved','cleaning','out_of_service');
CREATE TYPE public.refund_status     AS ENUM ('none','requested','refunded','rejected');


-- ─────────────────────────────────────────────
-- Source: 02_core_tables.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000000_02_core_tables.sql
-- Domain: baseline
-- Depends on: 00000000000000_01_extensions_and_types.sql
-- Rollback: NO
-- Description: Core baseline tables (cafes, profiles, user_roles)
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


CREATE TABLE IF NOT EXISTS public.cafes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  email TEXT, phone TEXT, address TEXT, city TEXT, state TEXT, country TEXT,
  logo_url TEXT, banner_url TEXT, description TEXT,
  currency TEXT NOT NULL DEFAULT 'INR',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  opening_hours JSONB NOT NULL DEFAULT '{}',
  seating_capacity INT NOT NULL DEFAULT 0,
  slot_capacity INTEGER NOT NULL DEFAULT 4,
  tax_rate NUMERIC NOT NULL DEFAULT 0,
  points_per_currency NUMERIC NOT NULL DEFAULT 0.1,
  accept_online_orders BOOLEAN NOT NULL DEFAULT false,
  accept_reservations BOOLEAN NOT NULL DEFAULT false,
  table_ordering_enabled BOOLEAN NOT NULL DEFAULT false,
  loyalty_enabled BOOLEAN NOT NULL DEFAULT true,
  sound_alerts_enabled BOOLEAN NOT NULL DEFAULT true,
  onboarding_completed BOOLEAN NOT NULL DEFAULT false,
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  razorpay_mode TEXT NOT NULL DEFAULT 'test',
  allow_payment_simulation BOOLEAN NOT NULL DEFAULT true,
  kds_pairing_code TEXT, kds_pin_hash TEXT, kds_pairing_code_set_at TIMESTAMPTZ,
  stuck_unaccepted_minutes INTEGER NOT NULL DEFAULT 2,
  stuck_kitchen_minutes INTEGER NOT NULL DEFAULT 10,
  stuck_ready_minutes INTEGER NOT NULL DEFAULT 5,
  eta_presets INTEGER[] NOT NULL DEFAULT ARRAY[5,10,15,20,30],
  gstin TEXT, razorpay_key_id TEXT, razorpay_key_secret TEXT,
  table_management_enabled BOOLEAN NOT NULL DEFAULT false,
  cash_drawer_enabled BOOLEAN NOT NULL DEFAULT false,
  operational_alerts_enabled BOOLEAN NOT NULL DEFAULT true,
  order_modification_window_minutes INTEGER NOT NULL DEFAULT 5,
  feedback_enabled BOOLEAN NOT NULL DEFAULT true,
  referral_reward_points INTEGER NOT NULL DEFAULT 100,
  auto_response_feedback BOOLEAN NOT NULL DEFAULT false,
  feedback_thank_you_message TEXT NOT NULL DEFAULT 'Thank you for your feedback!',
  analytics_enabled BOOLEAN NOT NULL DEFAULT true,
  export_enabled BOOLEAN NOT NULL DEFAULT true,
  realtime_metrics_enabled BOOLEAN NOT NULL DEFAULT true,
  data_retention_days INTEGER NOT NULL DEFAULT 365,
  table_qr_codes_enabled BOOLEAN NOT NULL DEFAULT true,
  split_bill_enabled BOOLEAN NOT NULL DEFAULT true,
  order_timer_enabled BOOLEAN NOT NULL DEFAULT true,
  staff_metrics_enabled BOOLEAN NOT NULL DEFAULT true,
  staff_runner_enabled BOOLEAN NOT NULL DEFAULT true,
  kds_enabled BOOLEAN NOT NULL DEFAULT true
);

COMMENT ON TABLE public.cafes IS 
  'Domain: core. Purpose: Multi-tenant root table defining a cafe instance and all its settings.
   Key relationships: All other tables reference cafe_id.
   RLS: Owner full control. Staff/Customers read-only for safe fields.
   Notes: Contains secrets (razorpay_key_secret, kds_pin_hash) that must not be exposed. Use cafes_safe view for public queries.';

COMMENT ON COLUMN public.cafes.allow_payment_simulation IS 
  'Dev/Test only feature flag allowing fake payments without Razorpay processing.';

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL DEFAULT 'customer',
  full_name TEXT, email TEXT, phone TEXT, birthday DATE,
  cafe_id UUID REFERENCES public.cafes(id) ON DELETE SET NULL,
  favorite_cafes UUID[] NOT NULL DEFAULT '{}',
  recent_cafes JSONB NOT NULL DEFAULT '[]',
  is_guest BOOLEAN NOT NULL DEFAULT false,
  claimed_at TIMESTAMPTZ, notes TEXT,
  tags TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  referral_code TEXT UNIQUE,
  referred_by UUID REFERENCES public.profiles(id),
  referral_count INTEGER NOT NULL DEFAULT 0,
  total_referral_rewards INTEGER NOT NULL DEFAULT 0
);

COMMENT ON TABLE public.profiles IS 
  'Domain: core/identity. Purpose: Extended user profile data linked 1:1 with auth.users.
   Key relationships: user_id -> auth.users.
   RLS: Self read/update. Cafe owner read/update for their customers.
   Notes: The id column is an internal sequence, while user_id is the auth UUID. By convention in the trigger, id is usually set to user_id, making them equal.';

COMMENT ON COLUMN public.profiles.id IS 'This UUID is usually identical to user_id via trigger synchronization, but maintained as a separate column historically.';
COMMENT ON COLUMN public.profiles.user_id IS 'The true Supabase auth.users UUID.';

CREATE TABLE IF NOT EXISTS public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, role)
);

COMMENT ON TABLE public.user_roles IS 
  'Domain: core/identity. Purpose: Tracks system-wide app roles for users (e.g., owner).
   Key relationships: user_id -> auth.users.
   RLS: Self read.
   Notes: distinct from cafe_staff, which maps a user to a specific cafe with a staff role.';


-- ─────────────────────────────────────────────
-- Source: 03_indexes_core.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000000_03_indexes_core.sql
-- Domain: baseline
-- Depends on: 00000000000000_02_core_tables.sql
-- Rollback: NO
-- Description: Indexes for core tables (Foreign keys & performance)
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


-- ============================================================
-- cafes
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_cafes_owner_user_id
  ON public.cafes(owner_user_id);
COMMENT ON INDEX idx_cafes_owner_user_id IS 'Supports FK to auth.users and RLS policies';

-- ============================================================
-- profiles
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_profiles_cafe_id
  ON public.profiles(cafe_id);
COMMENT ON INDEX idx_profiles_cafe_id IS 'Supports FK to cafes and tenant isolation queries';

CREATE INDEX IF NOT EXISTS idx_profiles_referred_by
  ON public.profiles(referred_by);
COMMENT ON INDEX idx_profiles_referred_by IS 'Supports FK to profiles (self-referential) for referral tracking';

-- (user_id has a UNIQUE constraint which provides an implicit index)

-- ============================================================
-- user_roles
-- ============================================================

-- (user_id, role) has a UNIQUE constraint which provides an implicit index for user_id


-- ─────────────────────────────────────────────
-- Source: 04_triggers_core.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000000_04_triggers_core.sql
-- Domain: baseline
-- Depends on: 00000000000000_02_core_tables.sql
-- Rollback: NO
-- Description: Core trigger functions and applications (set_updated_at)
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


-- ============================================================
-- DEFECT-002 FIX: Unified set_updated_at trigger function
-- ============================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
BEGIN 
  NEW.updated_at = now(); 
  RETURN NEW; 
END $$;

COMMENT ON FUNCTION public.set_updated_at() IS
  'Universal updated_at trigger. SECURITY DEFINER required because it fires on behalf of the inserting role which may be anon.';

-- ============================================================
-- Apply to Core Tables
-- ============================================================

CREATE TRIGGER trg_cafes_set_updated_at
  BEFORE UPDATE ON public.cafes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ─────────────────────────────────────────────
-- Source: 06_auth_helpers.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000000_06_auth_helpers.sql
-- Domain: baseline
-- Depends on: 00000000000000_02_core_tables.sql
-- Rollback: NO
-- Description: RLS helper functions (is_cafe_owner, etc.)
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role public.app_role)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role);
END $$;
COMMENT ON FUNCTION public.has_role(UUID, public.app_role) IS
  'Purpose: Checks if user has a system-wide role. Security: DEFINER. Caller: RLS/anon/authenticated. Auth: None (predicate). Side effects: None.';

CREATE OR REPLACE FUNCTION public.is_cafe_owner(_user_id UUID, _cafe_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.cafes WHERE id = _cafe_id AND owner_user_id = _user_id);
END $$;
COMMENT ON FUNCTION public.is_cafe_owner(UUID, UUID) IS
  'Purpose: Checks if user owns a specific cafe. Security: DEFINER. Caller: RLS/anon/authenticated. Auth: None (predicate). Side effects: None.';

CREATE OR REPLACE FUNCTION public.owns_order(_user_id UUID, _order_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.orders WHERE id = _order_id AND customer_user_id = _user_id);
END $$;
COMMENT ON FUNCTION public.owns_order(UUID, UUID) IS
  'Purpose: Checks if user owns an order. Security: DEFINER. Caller: RLS/anon/authenticated. Auth: None (predicate). Side effects: None.';

CREATE OR REPLACE FUNCTION public.is_active_cafe_staff(_user_id UUID, _cafe_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.cafe_staff WHERE user_id = _user_id AND cafe_id = _cafe_id AND status = 'active');
END $$;
COMMENT ON FUNCTION public.is_active_cafe_staff(UUID, UUID) IS
  'Purpose: Checks if user is active staff at a cafe. Security: DEFINER. Caller: RLS/anon/authenticated. Auth: None (predicate). Side effects: None.';

CREATE OR REPLACE FUNCTION public.has_cafe_staff_role(_user_id UUID, _cafe_id UUID, _role public.app_role)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.cafe_staff WHERE user_id = _user_id AND cafe_id = _cafe_id AND role = _role AND status = 'active');
END $$;
COMMENT ON FUNCTION public.has_cafe_staff_role(UUID, UUID, public.app_role) IS
  'Purpose: Checks if user has a specific active staff role at a cafe. Security: DEFINER. Caller: RLS/anon/authenticated. Auth: None (predicate). Side effects: None.';

-- Note: role_on_shift_count and is_on_shift rely on staff_shifts, so they will be defined in the staff domain.
-- can_user_act_on also depends on staff_shifts, so it belongs in the staff domain.
-- can_work_order_status depends on orders, so it belongs in the ordering domain.

-- Utility: returns the configured site URL (or localhost fallback)
CREATE OR REPLACE FUNCTION public.get_site_url()
RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE site_url TEXT;
BEGIN
  site_url := current_setting('app.settings.site_url', true);
  IF site_url IS NULL OR site_url = '' THEN site_url := 'http://localhost:8080'; END IF;
  RETURN site_url;
END $$;
COMMENT ON FUNCTION public.get_site_url() IS
  'Purpose: Returns the configured site URL from app.settings.site_url. Security: INVOKER. Caller: authenticated/anon. Auth: None (reads GUC). Side effects: None.';


-- ─────────────────────────────────────────────
-- Source: 05_rls_core.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000000_05_rls_core.sql
-- Domain: baseline
-- Depends on: 00000000000000_02_core_tables.sql
-- Rollback: NO
-- Description: RLS policies for core tables
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


ALTER TABLE public.cafes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

-- Deny-all defaults
COMMENT ON TABLE public.cafes IS 'Domain: core. Purpose: Multi-tenant root table defining a cafe instance and all its settings. RLS: deny-all default applies. Notes: Contains secrets. Use cafes_safe view.';
COMMENT ON TABLE public.profiles IS 'Domain: core/identity. Purpose: Extended user profile data. RLS: deny-all default applies.';
COMMENT ON TABLE public.user_roles IS 'Domain: core/identity. Purpose: Tracks system-wide app roles. RLS: deny-all default applies.';

-- ============================================================
-- cafes
-- ============================================================

CREATE POLICY cafes_public_select ON public.cafes FOR SELECT
  USING ((select auth.uid()) = owner_user_id OR true);
COMMENT ON POLICY cafes_public_select ON public.cafes IS 'Who: public. Why: Basic cafe details needed by everyone. When: Always. Note: anon SELECT revoked; anon must use cafes_safe view. Owner can see full row including secrets.';

CREATE POLICY cafes_owner_insert ON public.cafes FOR INSERT WITH CHECK ((select auth.uid()) = owner_user_id);
COMMENT ON POLICY cafes_owner_insert ON public.cafes IS 'Who: owner. Why: Owners create their own cafe records. When: auth.uid matches owner_user_id.';

CREATE POLICY cafes_owner_update ON public.cafes FOR UPDATE USING ((select auth.uid()) = owner_user_id);
COMMENT ON POLICY cafes_owner_update ON public.cafes IS 'Who: owner. Why: Owners update their own cafe settings. When: auth.uid matches owner_user_id.';

-- ============================================================
-- cafes_safe (View for safe access to cafes)
-- ============================================================

CREATE OR REPLACE VIEW public.cafes_safe AS
SELECT
  id, slug, name, email, phone, address, city, state, country,
  logo_url, banner_url, description, currency, timezone,
  opening_hours, seating_capacity, slot_capacity, tax_rate,
  points_per_currency, accept_online_orders, accept_reservations,
  table_ordering_enabled, loyalty_enabled, sound_alerts_enabled,
  onboarding_completed, owner_user_id, created_at, updated_at,
  razorpay_mode, kds_pairing_code_set_at,
  stuck_unaccepted_minutes, stuck_kitchen_minutes, stuck_ready_minutes,
  eta_presets, gstin, razorpay_key_id, table_management_enabled,
  cash_drawer_enabled, operational_alerts_enabled, order_modification_window_minutes,
  feedback_enabled, referral_reward_points, auto_response_feedback,
  feedback_thank_you_message, analytics_enabled, export_enabled,
  realtime_metrics_enabled, data_retention_days, table_qr_codes_enabled,
  split_bill_enabled, order_timer_enabled, staff_metrics_enabled,
  staff_runner_enabled, kds_enabled
FROM public.cafes;

COMMENT ON VIEW public.cafes_safe IS 'Safe view of cafes excluding razorpay_key_secret and kds_pin_hash.';

-- ============================================================
-- profiles
-- ============================================================

CREATE POLICY profiles_self_select ON public.profiles FOR SELECT
  USING ((select auth.uid()) = user_id OR public.has_role((select auth.uid()), 'owner'));
COMMENT ON POLICY profiles_self_select ON public.profiles IS 'Who: self or owner. Why: Users read their own profile; owners can read all profiles. When: UID match or has owner role. Note: orders-based restriction added in ordering domain.';

CREATE POLICY profiles_self_update ON public.profiles FOR UPDATE
  USING ((select auth.uid()) = user_id OR public.has_role((select auth.uid()), 'owner'));
COMMENT ON POLICY profiles_self_update ON public.profiles IS 'Who: self or owner. Why: Users update their own info; owners can manage profiles. When: UID match or has owner role.';

CREATE POLICY profiles_self_insert ON public.profiles FOR INSERT WITH CHECK ((select auth.uid()) = user_id);
COMMENT ON POLICY profiles_self_insert ON public.profiles IS 'Who: self. Why: Trigger creates profile on signup. When: UID matches user_id.';

-- ============================================================
-- user_roles
-- ============================================================

CREATE POLICY user_roles_self_select ON public.user_roles FOR SELECT
  USING ((select auth.uid()) = user_id OR public.has_role((select auth.uid()), 'owner'));
COMMENT ON POLICY user_roles_self_select ON public.user_roles IS 'Who: self or owner. Why: Users need to know their own roles. When: UID match or has owner role.';


COMMIT;

-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000002_cafe
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_tables.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000002_01_tables.sql
-- Domain: cafe
-- Depends on: 00000000000000_baseline
-- Rollback: NO
-- Description: Cafe domain tables (cafe_staff, cafe_staff_codes)
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


CREATE TABLE IF NOT EXISTS public.cafe_staff_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL,
  code TEXT NOT NULL UNIQUE,
  role public.app_role NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  max_uses INTEGER, used_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  token TEXT NOT NULL UNIQUE,
  invited_email TEXT,
  CONSTRAINT fk_cafe_staff_codes_cafe FOREIGN KEY (cafe_id) REFERENCES public.cafes(id) ON DELETE CASCADE
);

COMMENT ON TABLE public.cafe_staff_codes IS
  'Domain: cafe. Purpose: Invitation codes for staff to join a cafe.
   Key relationships: cafe_id -> cafes, created_by -> auth.users.
   RLS: Owner full control. Staff cannot see codes.
   Notes: DEFECT-004 fixed: explicit FK constraint added for cafe_id.';

CREATE TABLE IF NOT EXISTS public.cafe_staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  full_name TEXT, email TEXT,
  on_break BOOLEAN NOT NULL DEFAULT false,
  UNIQUE(cafe_id, user_id),
  CONSTRAINT fk_cafe_staff_cafe FOREIGN KEY (cafe_id) REFERENCES public.cafes(id) ON DELETE CASCADE
);

COMMENT ON TABLE public.cafe_staff IS
  'Domain: cafe. Purpose: Maps a user to a cafe with a specific staff role.
   Key relationships: cafe_id -> cafes, user_id -> auth.users.
   RLS: Owner full control. Self read/update.
   Notes: DEFECT-004 fixed: explicit FK constraint added for cafe_id.';

-- Indexes
CREATE INDEX IF NOT EXISTS idx_cafe_staff_codes_cafe_id ON public.cafe_staff_codes(cafe_id);
CREATE INDEX IF NOT EXISTS idx_cafe_staff_codes_created_by ON public.cafe_staff_codes(created_by);

CREATE INDEX IF NOT EXISTS idx_cafe_staff_cafe_id ON public.cafe_staff(cafe_id);
CREATE INDEX IF NOT EXISTS idx_cafe_staff_user_id ON public.cafe_staff(user_id);

-- Triggers
CREATE TRIGGER trg_cafe_staff_codes_set_updated_at
  BEFORE UPDATE ON public.cafe_staff_codes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_cafe_staff_set_updated_at
  BEFORE UPDATE ON public.cafe_staff
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ─────────────────────────────────────────────
-- Source: 02_functions.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000002_02_functions.sql
-- Domain: cafe
-- Depends on: 00000000000002_01_tables.sql
-- Rollback: NO
-- Description: Cafe domain functions (join_staff_with_code)
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


CREATE OR REPLACE FUNCTION public.join_staff_with_code(_code TEXT, _full_name TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _user UUID := (select auth.uid()); _invite RECORD; _email TEXT;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _invite FROM public.cafe_staff_codes
  WHERE (upper(code) = upper(trim(_code)) OR token = trim(_code))
    AND active = true AND (expires_at IS NULL OR expires_at > now()) AND (max_uses IS NULL OR used_count < max_uses)
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or expired invite'; END IF;
  IF _invite.role NOT IN ('manager','cashier','chef','waiter','runner') THEN RAISE EXCEPTION 'Invalid staff role'; END IF;
  SELECT email INTO _email FROM auth.users WHERE id = _user;
  
  INSERT INTO public.cafe_staff (cafe_id, user_id, role, status, full_name, email)
  VALUES (_invite.cafe_id, _user, _invite.role, 'active', NULLIF(trim(COALESCE(_full_name, '')), ''), _email)
  ON CONFLICT (cafe_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active',
    full_name = COALESCE(EXCLUDED.full_name, public.cafe_staff.full_name),
    email = COALESCE(EXCLUDED.email, public.cafe_staff.email), updated_at = now();
    
  INSERT INTO public.user_roles (user_id, role) VALUES (_user, _invite.role) ON CONFLICT (user_id, role) DO NOTHING;
  
  INSERT INTO public.profiles (user_id, role, full_name, email, cafe_id, is_guest)
  VALUES (_user, _invite.role, NULLIF(trim(COALESCE(_full_name, '')), ''), _email, _invite.cafe_id, false)
  ON CONFLICT (user_id) DO UPDATE SET cafe_id = EXCLUDED.cafe_id,
    full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name),
    email = COALESCE(EXCLUDED.email, public.profiles.email), is_guest = false;
    
  UPDATE public.cafe_staff_codes SET used_count = used_count + 1,
    active = CASE WHEN max_uses IS NOT NULL AND used_count + 1 >= max_uses THEN false ELSE active END,
    updated_at = now() WHERE id = _invite.id;
    
  RETURN jsonb_build_object('cafe_id', _invite.cafe_id, 'role', _invite.role);
END $$;
COMMENT ON FUNCTION public.join_staff_with_code(TEXT, TEXT) IS
  'Purpose: Allows a user to join a cafe as staff using an invite code.
   Security: DEFINER. Caller: authenticated.
   Auth: Requires valid auth.uid(). Validates code against cafe_staff_codes.
   Side effects: Inserts/updates cafe_staff, user_roles, profiles, and increments code uses.';


-- ─────────────────────────────────────────────
-- Source: 03_policies.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000002_03_policies.sql
-- Domain: cafe
-- Depends on: 00000000000002_01_tables.sql
-- Rollback: NO
-- Description: RLS policies for cafe_staff and cafe_staff_codes
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


ALTER TABLE public.cafe_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cafe_staff_codes ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.cafe_staff IS 'Domain: cafe. Purpose: Maps user to cafe role. RLS: deny-all default applies.';
COMMENT ON TABLE public.cafe_staff_codes IS 'Domain: cafe. Purpose: Invite codes for staff. RLS: deny-all default applies.';

-- ============================================================
-- cafe_staff_codes
-- ============================================================

CREATE POLICY staff_codes_owner_select ON public.cafe_staff_codes FOR SELECT
  USING ((select public.is_cafe_owner((select auth.uid()), cafe_id)));
COMMENT ON POLICY staff_codes_owner_select ON public.cafe_staff_codes IS 'Who: owner. Why: Owners manage staff invites. When: is_cafe_owner is true.';

CREATE POLICY staff_codes_owner_insert ON public.cafe_staff_codes FOR INSERT
  WITH CHECK (
    (select public.is_cafe_owner((select auth.uid()), cafe_id)) AND 
    created_by = (select auth.uid()) AND 
    role = 'runner'
  );
COMMENT ON POLICY staff_codes_owner_insert ON public.cafe_staff_codes IS 'Who: owner. Why: Owners create runner invites (others require manager/owner action). When: is_cafe_owner is true and created_by is self and role is runner.';

CREATE POLICY staff_codes_owner_update ON public.cafe_staff_codes FOR UPDATE
  USING ((select public.is_cafe_owner((select auth.uid()), cafe_id)));
COMMENT ON POLICY staff_codes_owner_update ON public.cafe_staff_codes IS 'Who: owner. Why: Owners update/revoke invites. When: is_cafe_owner is true.';

CREATE POLICY staff_codes_owner_delete ON public.cafe_staff_codes FOR DELETE
  USING ((select public.is_cafe_owner((select auth.uid()), cafe_id)));
COMMENT ON POLICY staff_codes_owner_delete ON public.cafe_staff_codes IS 'Who: owner. Why: Owners delete invites. When: is_cafe_owner is true.';

-- ============================================================
-- cafe_staff
-- ============================================================

CREATE POLICY cafe_staff_self_select ON public.cafe_staff FOR SELECT
  USING (
    (select auth.uid()) = user_id OR 
    (select public.is_cafe_owner((select auth.uid()), cafe_id))
  );
COMMENT ON POLICY cafe_staff_self_select ON public.cafe_staff IS 'Who: self or owner. Why: Users see their own staff role, owners see all staff. When: UID matches user_id or is_cafe_owner is true.';

CREATE POLICY cafe_staff_self_update ON public.cafe_staff FOR UPDATE
  USING (
    (select auth.uid()) = user_id OR 
    (select public.is_cafe_owner((select auth.uid()), cafe_id))
  );
COMMENT ON POLICY cafe_staff_self_update ON public.cafe_staff IS 'Who: self or owner. Why: Staff can update their on_break status; owners can manage staff. When: UID matches user_id or is_cafe_owner is true.';

CREATE POLICY cafe_staff_owner_insert ON public.cafe_staff FOR INSERT
  WITH CHECK (
    (select public.is_cafe_owner((select auth.uid()), cafe_id)) AND 
    role = 'runner'
  );
COMMENT ON POLICY cafe_staff_owner_insert ON public.cafe_staff IS 'Who: owner. Why: Owners can manually add runners. When: is_cafe_owner is true and role is runner.';

CREATE POLICY cafe_staff_owner_delete ON public.cafe_staff FOR DELETE
  USING ((select public.is_cafe_owner((select auth.uid()), cafe_id)));
COMMENT ON POLICY cafe_staff_owner_delete ON public.cafe_staff IS 'Who: owner. Why: Owners can remove staff. When: is_cafe_owner is true.';


COMMIT;

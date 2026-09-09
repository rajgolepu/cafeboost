-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260621000002_fix_owner_profile_cafe_id.sql
-- Purpose:  Fix BUG-7+8 — owner onboarding creates cafe but never links
--           profile.cafe_id, so any code that reads profile.cafe_id returns
--           NULL and the owner looks like an orphan.
--
-- Fixes:
--   1. become_cafe_owner: also UPDATE profiles.cafe_id when promoting
--   2. Backfill: link profile.cafe_id for all existing owners whose
--      profile.cafe_id is NULL but they own at least one cafe
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────────────────────────────
-- 1. become_cafe_owner — also set profile.cafe_id
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.become_cafe_owner()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _u UUID := (SELECT auth.uid());
  _cafe_id UUID;
BEGIN
  IF _u IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  -- Caller must already own at least one cafe row.
  SELECT id INTO _cafe_id
  FROM public.cafes
  WHERE owner_user_id = _u
  ORDER BY created_at ASC
  LIMIT 1;

  IF _cafe_id IS NULL THEN
    RAISE EXCEPTION 'You must create a cafe before claiming owner role';
  END IF;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (_u, 'owner'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  UPDATE public.profiles SET role = 'owner'::public.app_role
  WHERE user_id = _u AND role = 'customer'::public.app_role;

  -- BUG-7+8 FIX: link profile.cafe_id so any code reading the profile
  -- (sidebar nav, /for-cafes/* redirects, /app routes role check) sees
  -- the cafe instead of NULL.
  UPDATE public.profiles SET cafe_id = _cafe_id
  WHERE user_id = _u AND cafe_id IS NULL;

  RETURN jsonb_build_object('user_id', _u, 'cafe_id', _cafe_id, 'role', 'owner');
END $$;
COMMENT ON FUNCTION public.become_cafe_owner() IS
  'Self-promotes the calling authenticated user to the owner role, '
  'provided they have already inserted a cafe row owned by themselves. '
  'Also links profiles.cafe_id to the owner cafe so dependent UI works. '
  'Replaces the unsafe pattern of trusting raw_user_meta_data.role at signup.';
GRANT EXECUTE ON FUNCTION public.become_cafe_owner() TO authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 2. Backfill existing owners — link profile.cafe_id to their earliest cafe
-- ─────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  _owner RECORD;
  _cafe_id UUID;
BEGIN
  FOR _owner IN
    SELECT ur.user_id
    FROM public.user_roles ur
    WHERE ur.role = 'owner'
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = ur.user_id AND p.cafe_id IS NOT NULL)
  LOOP
    SELECT c.id INTO _cafe_id
    FROM public.cafes c
    WHERE c.owner_user_id = _owner.user_id
    ORDER BY c.created_at ASC
    LIMIT 1;
    IF _cafe_id IS NOT NULL THEN
      UPDATE public.profiles SET cafe_id = _cafe_id WHERE user_id = _owner.user_id AND cafe_id IS NULL;
    END IF;
  END LOOP;
END $$;


COMMIT;

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000001_identity
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 02_functions.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000001_02_functions.sql
-- Domain: identity
-- Depends on: 00000000000000_baseline
-- Rollback: NO
-- Description: Identity functions for handling user auth lifecycle
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _role TEXT; _is_guest BOOLEAN;
BEGIN
  _role := COALESCE(NEW.raw_user_meta_data->>'role', NEW.raw_app_meta_data->>'role', 'customer');
  _is_guest := COALESCE(NEW.is_anonymous, (NEW.raw_user_meta_data->>'is_anonymous')::BOOLEAN, false);
  INSERT INTO public.profiles (id, user_id, role, full_name, email, phone, birthday, is_guest)
  VALUES (NEW.id, NEW.id, _role::public.app_role,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email), NEW.email,
    NEW.raw_user_meta_data->>'phone', NULLIF(NEW.raw_user_meta_data->>'birthday','')::DATE, _is_guest)
  ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, full_name = EXCLUDED.full_name,
    email = EXCLUDED.email, is_guest = EXCLUDED.is_guest;
  INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, _role::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION public.handle_new_user() IS
  'Purpose: Trigger function to create a profile and user_role when a new auth.users record is created.
   Security: DEFINER. Caller: trigger.
   Auth: Runs as owner.
   Side effects: Inserts into profiles and user_roles.';

CREATE OR REPLACE FUNCTION public.merge_guest_into_user(_new_user_id UUID, _email TEXT, _phone TEXT)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _guest RECORD; _moved INT := 0;
BEGIN
  IF _new_user_id IS NULL THEN RETURN 0; END IF;
  FOR _guest IN SELECT user_id FROM public.profiles WHERE is_guest = true AND user_id <> _new_user_id
    AND ((_email IS NOT NULL AND email = _email) OR (_phone IS NOT NULL AND phone = _phone))
  LOOP
    UPDATE public.orders SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    UPDATE public.bookings SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    UPDATE public.loyalty_transactions SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    UPDATE public.reward_redemptions SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    UPDATE public.loyalty_memberships SET customer_user_id = _new_user_id WHERE customer_user_id = _guest.user_id;
    DELETE FROM public.profiles WHERE user_id = _guest.user_id;
    _moved := _moved + 1;
  END LOOP;
  RETURN _moved;
END $$;
COMMENT ON FUNCTION public.merge_guest_into_user(UUID, TEXT, TEXT) IS
  'Purpose: Merges guest orders/bookings/loyalty into a newly claimed auth account based on matching email/phone.
   Security: DEFINER. Caller: anon (via handle_user_claimed or explicit merge API).
   Auth: Internal logic ensures only guest records matching the claimed email/phone are merged.
   Side effects: Modifies orders, bookings, loyalty_transactions, reward_redemptions, loyalty_memberships. Deletes old guest profile.';

CREATE OR REPLACE FUNCTION public.handle_user_claimed()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (OLD.is_anonymous IS TRUE) AND NEW.is_anonymous IS FALSE
     AND (NEW.email IS NOT NULL OR NEW.phone IS NOT NULL) THEN
    UPDATE public.profiles SET is_guest = false, claimed_at = COALESCE(claimed_at, now()),
      email = COALESCE(NEW.email, email), phone = COALESCE(NEW.phone, phone) WHERE user_id = NEW.id;
    PERFORM public.merge_guest_into_user(NEW.id, NEW.email, NEW.phone);
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION public.handle_user_claimed() IS
  'Purpose: Trigger function to handle when an anonymous guest account is claimed and upgraded to a permanent account.
   Security: DEFINER. Caller: trigger.
   Auth: Runs as owner.
   Side effects: Updates profile to not-guest, calls merge_guest_into_user.';


-- ─────────────────────────────────────────────
-- Source: 03_triggers.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000001_03_triggers.sql
-- Domain: identity
-- Depends on: 00000000000001_02_functions.sql
-- Rollback: NO
-- Description: Identity triggers (auth.users)
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


CREATE TRIGGER on_auth_user_created 
  AFTER INSERT ON auth.users 
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE TRIGGER on_auth_user_claimed 
  AFTER UPDATE ON auth.users 
  FOR EACH ROW EXECUTE FUNCTION public.handle_user_claimed();


COMMIT;

-- ============================================================
-- MIGRATION: 20260515000002_referral_rpcs.sql
-- Date: 2026-05-15
-- Purpose: Move referral logic to server-side RPCs for atomicity.
-- ============================================================

-- 1. Get or create referral code
CREATE OR REPLACE FUNCTION public.get_or_create_referral_code(_user_id UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    _code TEXT;
BEGIN
    -- 1. Try to get existing code
    SELECT referral_code INTO _code FROM public.profiles WHERE id = _user_id;
    
    IF _code IS NOT NULL THEN
        RETURN _code;
    END IF;
    
    -- 2. Generate new code if missing
    _code := public.generate_referral_code(_user_id);
    
    -- 3. Update profile
    UPDATE public.profiles SET referral_code = _code WHERE id = _user_id;
    
    RETURN _code;
END;
$$;

-- 2. Apply referral code during signup/onboarding
CREATE OR REPLACE FUNCTION public.apply_referral_code(_code TEXT, _referred_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    _referrer_id UUID;
BEGIN
    -- 1. Find referrer
    SELECT id INTO _referrer_id FROM public.profiles WHERE referral_code = _code;
    
    IF _referrer_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'message', 'Invalid referral code');
    END IF;
    
    IF _referrer_id = _referred_id THEN
        RETURN jsonb_build_object('success', false, 'message', 'Cannot refer yourself');
    END IF;
    
    -- 2. Update referred user's profile
    UPDATE public.profiles SET referred_by = _referrer_id WHERE id = _referred_id;
    
    -- 3. Create referral record (if not exists)
    INSERT INTO public.referrals (referrer_id, referred_id, status)
    VALUES (_referrer_id, _referred_id, 'pending')
    ON CONFLICT (referred_id) DO NOTHING;
    
    RETURN jsonb_build_object('success', true, 'message', 'Referral applied successfully');
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_or_create_referral_code(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.apply_referral_code(TEXT, UUID) TO authenticated;

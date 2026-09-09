-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000006_loyalty
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_tables.sql
-- ─────────────────────────────────────────────

-- Tables for Loyalty & Referrals

CREATE TABLE IF NOT EXISTS public.loyalty_rewards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT,
  required_points INT NOT NULL DEFAULT 100,
  kind public.reward_kind NOT NULL DEFAULT 'points',
  metadata JSONB NOT NULL DEFAULT '{}',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.loyalty_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  customer_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  loyalty_points INT NOT NULL DEFAULT 0,
  total_visits INT NOT NULL DEFAULT 0,
  last_visit_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(cafe_id, customer_user_id)
);

CREATE TABLE IF NOT EXISTS public.loyalty_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  customer_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  points INT NOT NULL,
  type public.loyalty_txn_type NOT NULL DEFAULT 'earned',
  note TEXT, related_order_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.reward_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id UUID NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  customer_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reward_id UUID NOT NULL REFERENCES public.loyalty_rewards(id) ON DELETE CASCADE,
  reward_title TEXT NOT NULL,
  points_spent INT NOT NULL,
  code TEXT NOT NULL,
  status public.redemption_status NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  redeemed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE ON UPDATE CASCADE,
  referred_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE ON UPDATE CASCADE,
  cafe_id UUID REFERENCES public.cafes(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','expired')),
  reward_points INTEGER NOT NULL DEFAULT 0,
  reward_awarded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE(referred_id)
);

-- FK indexes
CREATE INDEX IF NOT EXISTS idx_loyalty_rewards_cafe_id ON public.loyalty_rewards(cafe_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_memberships_cafe_id ON public.loyalty_memberships(cafe_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_memberships_customer_user_id ON public.loyalty_memberships(customer_user_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_transactions_cafe_id ON public.loyalty_transactions(cafe_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_transactions_customer_user_id ON public.loyalty_transactions(customer_user_id);
CREATE INDEX IF NOT EXISTS idx_reward_redemptions_cafe_id ON public.reward_redemptions(cafe_id);
CREATE INDEX IF NOT EXISTS idx_reward_redemptions_customer_user_id ON public.reward_redemptions(customer_user_id);
CREATE INDEX IF NOT EXISTS idx_reward_redemptions_reward_id ON public.reward_redemptions(reward_id);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer_id ON public.referrals(referrer_id);
CREATE INDEX IF NOT EXISTS idx_referrals_referred_id ON public.referrals(referred_id);
CREATE INDEX IF NOT EXISTS idx_referrals_cafe_id ON public.referrals(cafe_id);

-- Note: trg_notify_reward is defined in notifications/04_triggers.sql (after the function exists)


-- ─────────────────────────────────────────────
-- Source: 02_functions.sql
-- ─────────────────────────────────────────────

-- Functions for Loyalty & Referrals

CREATE OR REPLACE FUNCTION public.redeem_reward(_reward_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _user UUID := auth.uid(); _reward RECORD; _points INTEGER; _code TEXT; _redemption_id UUID;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT id, cafe_id, title, required_points, active INTO _reward FROM public.loyalty_rewards WHERE id = _reward_id;
  IF NOT FOUND OR _reward.active = false THEN RAISE EXCEPTION 'Reward not available'; END IF;
  SELECT loyalty_points INTO _points FROM public.loyalty_memberships
  WHERE cafe_id = _reward.cafe_id AND customer_user_id = _user FOR UPDATE;
  IF _points IS NULL OR _points < _reward.required_points THEN RAISE EXCEPTION 'Not enough points'; END IF;
  UPDATE public.loyalty_memberships SET loyalty_points = loyalty_points - _reward.required_points
  WHERE cafe_id = _reward.cafe_id AND customer_user_id = _user;
  _code := upper(substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 6));
  INSERT INTO public.reward_redemptions (cafe_id, customer_user_id, reward_id, reward_title, points_spent, code, status)
  VALUES (_reward.cafe_id, _user, _reward.id, _reward.title, _reward.required_points, _code, 'pending')
  RETURNING id INTO _redemption_id;
  INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note)
  VALUES (_reward.cafe_id, _user, -_reward.required_points, 'redeemed', _reward.title);
  RETURN jsonb_build_object('id', _redemption_id, 'code', _code, 'points_spent', _reward.required_points);
END $$;
COMMENT ON FUNCTION public.redeem_reward IS 'Redeems a loyalty reward and creates a transaction/redemption record.';

CREATE OR REPLACE FUNCTION public.approve_redemption(_redemption_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _cafe UUID;
BEGIN
  SELECT cafe_id INTO _cafe FROM public.reward_redemptions WHERE id = _redemption_id;
  IF _cafe IS NULL THEN RAISE EXCEPTION 'Redemption not found'; END IF;
  IF NOT public.is_cafe_owner(auth.uid(), _cafe) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.reward_redemptions SET status = 'redeemed', redeemed_at = now() WHERE id = _redemption_id AND status = 'pending';
END $$;
COMMENT ON FUNCTION public.approve_redemption IS 'Approves a pending reward redemption by a cafe owner.';

CREATE OR REPLACE FUNCTION public.adjust_loyalty_points(_cafe_id UUID, _customer_user_id UUID, _points INTEGER, _note TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _current INTEGER; _new INTEGER;
BEGIN
  IF NOT public.is_cafe_owner(auth.uid(), _cafe_id) THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT loyalty_points INTO _current FROM public.loyalty_memberships WHERE cafe_id = _cafe_id AND customer_user_id = _customer_user_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points) VALUES (_cafe_id, _customer_user_id, GREATEST(0, _points));
  ELSE
    _new := GREATEST(0, _current + _points);
    UPDATE public.loyalty_memberships SET loyalty_points = _new,
      last_visit_at = CASE WHEN _points > 0 THEN now() ELSE last_visit_at END
    WHERE cafe_id = _cafe_id AND customer_user_id = _customer_user_id;
  END IF;
  INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note)
  VALUES (_cafe_id, _customer_user_id, _points, 'manual', COALESCE(_note, 'Manual adjustment'));
END $$;
COMMENT ON FUNCTION public.adjust_loyalty_points IS 'Manually adjusts a customers loyalty points by a cafe owner.';

CREATE OR REPLACE FUNCTION public.generate_referral_code(_user_id UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _code TEXT; _base TEXT; _suffix INTEGER := 0;
BEGIN
  SELECT SUBSTRING(COALESCE(
    (SELECT full_name FROM public.profiles WHERE id = _user_id),
    (SELECT email FROM auth.users WHERE id = _user_id)
  ) FROM 1 FOR 3) INTO _base;
  _base := UPPER(REGEXP_REPLACE(_base, '[^A-Za-z]', 'X'));
  IF LENGTH(_base) < 3 THEN _base := 'REF'; END IF;
  LOOP
    IF _suffix = 0 THEN _code := _base; ELSE _code := _base || _suffix::TEXT; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE referral_code = _code) THEN RETURN _code; END IF;
    _suffix := _suffix + 1;
    IF _suffix > 999 THEN _code := _base || EXTRACT(EPOCH FROM now())::INTEGER::TEXT; RETURN SUBSTRING(_code FROM 1 FOR 10); END IF;
  END LOOP;
  RETURN _code; -- unreachable, satisfies linter
END $$;
COMMENT ON FUNCTION public.generate_referral_code IS 'Generates a unique referral code for a user.';

CREATE OR REPLACE FUNCTION public.get_or_create_referral_code(_user_id UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _code TEXT;
BEGIN
  SELECT referral_code INTO _code FROM public.profiles WHERE id = _user_id;
  IF _code IS NOT NULL THEN RETURN _code; END IF;
  _code := public.generate_referral_code(_user_id);
  UPDATE public.profiles SET referral_code = _code WHERE id = _user_id;
  RETURN _code;
END $$;
COMMENT ON FUNCTION public.get_or_create_referral_code IS 'Retrieves an existing referral code or generates a new one if it does not exist.';

CREATE OR REPLACE FUNCTION public.apply_referral_code(_code TEXT, _referred_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _referrer_id UUID;
BEGIN
  SELECT id INTO _referrer_id FROM public.profiles WHERE referral_code = _code;
  IF _referrer_id IS NULL THEN RETURN jsonb_build_object('success', false, 'message', 'Invalid code'); END IF;
  IF _referrer_id = _referred_id THEN RETURN jsonb_build_object('success', false, 'message', 'Cannot refer yourself'); END IF;
  UPDATE public.profiles SET referred_by = _referrer_id WHERE id = _referred_id;
  INSERT INTO public.referrals (referrer_id, referred_id, status) VALUES (_referrer_id, _referred_id, 'pending')
  ON CONFLICT (referred_id) DO NOTHING;
  RETURN jsonb_build_object('success', true);
END $$;
COMMENT ON FUNCTION public.apply_referral_code IS 'Applies a referral code for a new user and creates a pending referral.';

CREATE OR REPLACE FUNCTION public.complete_referral(_referral_id UUID, _cafe_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _referrer_id UUID; _referred_id UUID; _reward_points INTEGER;
BEGIN
  SELECT referrer_id, referred_id, reward_points INTO _referrer_id, _referred_id, _reward_points
  FROM public.referrals WHERE id = _referral_id AND status = 'pending';
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'message', 'Not found or processed'); END IF;
  UPDATE public.referrals SET status = 'completed', completed_at = now(), reward_awarded_at = now(), cafe_id = _cafe_id WHERE id = _referral_id;
  UPDATE public.profiles SET referral_count = COALESCE(referral_count, 0) + 1,
    total_referral_rewards = COALESCE(total_referral_rewards, 0) + COALESCE(_reward_points, 100) WHERE id = _referrer_id;
  -- Award to referrer
  INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
  VALUES (_cafe_id, _referrer_id, COALESCE(_reward_points, 100), 0, now())
  ON CONFLICT (cafe_id, customer_user_id) DO UPDATE SET
    loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points, last_visit_at = now();
  INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note)
  VALUES (_cafe_id, _referrer_id, COALESCE(_reward_points, 100), 'earned', 'Referral bonus');
  -- Award welcome points to referred
  INSERT INTO public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points, total_visits, last_visit_at)
  VALUES (_cafe_id, _referred_id, 50, 0, now())
  ON CONFLICT (cafe_id, customer_user_id) DO UPDATE SET
    loyalty_points = public.loyalty_memberships.loyalty_points + EXCLUDED.loyalty_points, last_visit_at = now();
  INSERT INTO public.loyalty_transactions (cafe_id, customer_user_id, points, type, note)
  VALUES (_cafe_id, _referred_id, 50, 'earned', 'Welcome bonus');
  RETURN jsonb_build_object('success', true, 'referrer_id', _referrer_id, 'referred_id', _referred_id,
    'reward_points', COALESCE(_reward_points, 100));
END $$;
COMMENT ON FUNCTION public.complete_referral IS 'Completes a referral and awards loyalty points to both the referrer and the referred user.';


-- ─────────────────────────────────────────────
-- Source: 03_policies.sql
-- ─────────────────────────────────────────────

-- RLS Policies for Loyalty & Referrals

ALTER TABLE public.loyalty_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reward_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;

-- public.loyalty_rewards
DROP POLICY IF EXISTS rewards_owner_insert ON public.loyalty_rewards;
CREATE POLICY rewards_owner_insert ON public.loyalty_rewards FOR INSERT WITH CHECK (public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY rewards_owner_insert ON public.loyalty_rewards IS 'Cafe owners can create loyalty rewards for their cafes.';

DROP POLICY IF EXISTS rewards_owner_update ON public.loyalty_rewards;
CREATE POLICY rewards_owner_update ON public.loyalty_rewards FOR UPDATE USING (public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY rewards_owner_update ON public.loyalty_rewards IS 'Cafe owners can update loyalty rewards for their cafes.';

DROP POLICY IF EXISTS rewards_owner_delete ON public.loyalty_rewards;
CREATE POLICY rewards_owner_delete ON public.loyalty_rewards FOR DELETE USING (public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY rewards_owner_delete ON public.loyalty_rewards IS 'Cafe owners can delete loyalty rewards for their cafes.';

-- public.loyalty_memberships
DROP POLICY IF EXISTS loyalty_mem_read ON public.loyalty_memberships;
CREATE POLICY loyalty_mem_read ON public.loyalty_memberships FOR SELECT USING (customer_user_id = (select auth.uid()) OR public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY loyalty_mem_read ON public.loyalty_memberships IS 'Customers can read their own memberships, cafe owners can read all memberships for their cafes.';

DROP POLICY IF EXISTS loyalty_mem_insert ON public.loyalty_memberships;
CREATE POLICY loyalty_mem_insert ON public.loyalty_memberships FOR INSERT WITH CHECK ((select auth.uid()) = customer_user_id);
COMMENT ON POLICY loyalty_mem_insert ON public.loyalty_memberships IS 'Customers can create their own memberships.';

DROP POLICY IF EXISTS loyalty_mem_update ON public.loyalty_memberships;
CREATE POLICY loyalty_mem_update ON public.loyalty_memberships FOR UPDATE USING (customer_user_id = (select auth.uid()) OR public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY loyalty_mem_update ON public.loyalty_memberships IS 'Customers and cafe owners can update memberships.';

-- public.loyalty_transactions
DROP POLICY IF EXISTS loyalty_txn_read ON public.loyalty_transactions;
CREATE POLICY loyalty_txn_read ON public.loyalty_transactions FOR SELECT USING (customer_user_id = (select auth.uid()) OR public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY loyalty_txn_read ON public.loyalty_transactions IS 'Customers can read their own transactions, cafe owners can read all transactions for their cafes.';

DROP POLICY IF EXISTS loyalty_txn_owner_insert ON public.loyalty_transactions;
CREATE POLICY loyalty_txn_owner_insert ON public.loyalty_transactions FOR INSERT WITH CHECK (public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY loyalty_txn_owner_insert ON public.loyalty_transactions IS 'Cafe owners can create loyalty transactions for their cafes.';

-- public.reward_redemptions
DROP POLICY IF EXISTS redemptions_read ON public.reward_redemptions;
CREATE POLICY redemptions_read ON public.reward_redemptions FOR SELECT USING (customer_user_id = (select auth.uid()) OR public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY redemptions_read ON public.reward_redemptions IS 'Customers can read their own redemptions, cafe owners can read all redemptions for their cafes.';

DROP POLICY IF EXISTS redemptions_owner_update ON public.reward_redemptions;
CREATE POLICY redemptions_owner_update ON public.reward_redemptions FOR UPDATE USING (public.is_cafe_owner((select auth.uid()), cafe_id));
COMMENT ON POLICY redemptions_owner_update ON public.reward_redemptions IS 'Cafe owners can update redemptions for their cafes.';

-- public.referrals
DROP POLICY IF EXISTS referrals_read ON public.referrals;
CREATE POLICY referrals_read ON public.referrals FOR SELECT USING ((select auth.uid()) = referrer_id OR (select auth.uid()) = referred_id OR public.is_active_cafe_staff((select auth.uid()), cafe_id));
COMMENT ON POLICY referrals_read ON public.referrals IS 'Users can read their own referrals (as referrer or referred), staff can read all referrals for their cafes.';

DROP POLICY IF EXISTS referrals_insert ON public.referrals;
CREATE POLICY referrals_insert ON public.referrals FOR INSERT WITH CHECK ((select auth.uid()) = referrer_id);
COMMENT ON POLICY referrals_insert ON public.referrals IS 'Users can create referrals as referrers.';

DROP POLICY IF EXISTS referrals_update ON public.referrals;
CREATE POLICY referrals_update ON public.referrals FOR UPDATE USING (public.is_active_cafe_staff((select auth.uid()), cafe_id));
COMMENT ON POLICY referrals_update ON public.referrals IS 'Staff can update referrals for their cafes.';


COMMIT;

-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260518180000_push_subscriptions.sql
-- Phase: 3 (Sellability)
--
-- Stores Web Push (VAPID) subscriptions per user. The `send-push` edge
-- function reads from here and POSTs to each endpoint.
--
-- Schema follows the standard PushSubscription JSON contract:
--   { endpoint, keys: { p256dh, auth } }
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cafe_id UUID REFERENCES public.cafes(id) ON DELETE CASCADE,    -- null = customer-side subscription
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  UNIQUE (user_id, endpoint)
);

COMMENT ON TABLE public.push_subscriptions IS
  'Web Push (VAPID) subscriptions. One row per user per device/browser.';

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON public.push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_cafe_id ON public.push_subscriptions(cafe_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

-- A user can only see/manage their own push subscriptions.
DROP POLICY IF EXISTS "Self read push subs" ON public.push_subscriptions;
CREATE POLICY "Self read push subs" ON public.push_subscriptions
  FOR SELECT USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Self insert push subs" ON public.push_subscriptions;
CREATE POLICY "Self insert push subs" ON public.push_subscriptions
  FOR INSERT WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Self delete push subs" ON public.push_subscriptions;
CREATE POLICY "Self delete push subs" ON public.push_subscriptions
  FOR DELETE USING (user_id = auth.uid());

-- Super admin reads everything (to debug delivery)
DROP POLICY IF EXISTS "Super admin read push subs" ON public.push_subscriptions;
CREATE POLICY "Super admin read push subs" ON public.push_subscriptions
  FOR SELECT USING (public.is_super_admin());

COMMIT;

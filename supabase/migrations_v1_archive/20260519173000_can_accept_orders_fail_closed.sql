-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519173000_can_accept_orders_fail_closed.sql
--
-- Problem:
--   can_accept_orders returns TRUE when no cafe_subscriptions row exists.
--   This means a cafe that somehow bypasses the auto-create trigger (or
--   whose row was deleted) gets free unlimited access.
--
-- Fix:
--   Return FALSE when no row is found. The auto-create trigger on cafes
--   INSERT guarantees every legitimate cafe has a row, so this only
--   catches edge cases and data corruption.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public.can_accept_orders(_cafe_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _status public.subscription_status;
  _trial_ends TIMESTAMPTZ;
  _past_due_since TIMESTAMPTZ;
  _grace_days INTEGER;
BEGIN
  SELECT status, trial_ends_at, past_due_since
    INTO _status, _trial_ends, _past_due_since
  FROM public.cafe_subscriptions
  WHERE cafe_id = _cafe_id;

  -- Fail closed: no subscription row = no orders allowed
  IF NOT FOUND THEN RETURN FALSE; END IF;

  IF _status IN ('cancelled', 'paused') THEN RETURN FALSE; END IF;

  IF _status = 'trialing' THEN
    RETURN _trial_ends IS NULL OR _trial_ends > now();
  END IF;

  IF _status = 'active' THEN RETURN TRUE; END IF;

  IF _status = 'past_due' THEN
    SELECT COALESCE((value->>'days')::INT, 7) INTO _grace_days
    FROM public.platform_settings WHERE key = 'past_due_grace_days';
    IF _grace_days IS NULL THEN _grace_days := 7; END IF;
    RETURN _past_due_since IS NULL
      OR (now() - _past_due_since) < (_grace_days || ' days')::INTERVAL;
  END IF;

  RETURN FALSE;
END $$;

COMMENT ON FUNCTION public.can_accept_orders(UUID) IS
  'Returns TRUE if the cafe can accept new orders based on subscription status. Fails CLOSED (returns FALSE) if no subscription row exists.';

COMMIT;

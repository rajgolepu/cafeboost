-- Fix: cafe_subscriptions missing from the supabase_realtime publication
-- (PRODUCTION_READINESS_PLAN 3.9). The owner subscription/plan UI relies on
-- realtime updates for subscription state changes; without it, those updates
-- never arrive over the websocket.
--
-- Mirrors the idempotent DO-block pattern used in 20260516000014_realtime_and_cron.sql.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.cafe_subscriptions;
    EXCEPTION WHEN duplicate_object THEN
      -- Already in the publication; safe to ignore.
      NULL;
    END;
  END IF;
END $$;

-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000100_realtime_and_cron
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_realtime_subscriptions.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000100_01_realtime_subscriptions.sql
-- Domain: realtime_and_cron
-- Depends on: All prior domain migrations
-- Rollback: NO
-- Description: Enables Supabase Realtime for specified tables
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


-- Enable Realtime subscriptions (these require publications in Supabase)
-- Supabase handles realtime internally via logical replication on the "supabase_realtime" publication.
-- IF NOT EXISTS isn't natively supported by ALTER PUBLICATION ADD TABLE, but we can catch exceptions if needed,
-- or use DO block.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.bookings;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.loyalty_memberships;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.loyalty_transactions;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.activity_logs;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.menu_items;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.tables;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cafe_staff;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_shifts;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_breaks;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.kds_devices;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.payment_attempts;
  END IF;
EXCEPTION WHEN OTHERS THEN
  -- Table might already be in publication, safe to ignore
END $$;


-- ─────────────────────────────────────────────
-- Source: 02_cron.sql
-- ─────────────────────────────────────────────

SELECT cron.unschedule('refresh-cafe-analytics')
  WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'refresh-cafe-analytics');
SELECT cron.schedule('refresh-cafe-analytics', '*/30 * * * *', 'SELECT public.refresh_cafe_analytics()');


COMMIT;

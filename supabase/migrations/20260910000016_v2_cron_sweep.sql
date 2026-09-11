-- ============================================================================
-- Backend v2 — Migration 16: pg_cron job for subscription lifecycle sweep
-- ============================================================================
-- sweep_subscription_lifecycle() exists (migration 03) but was never
-- scheduled. Without this, expired trials silently stay 'trialing' in the
-- status column (the functional gate already checks trial_ends_at directly,
-- so orders are correctly blocked — but the UI shows the wrong status and
-- dunning notifications never fire).
--
-- Runs every hour. pg_cron is already enabled (migration 01).
-- The function guards against non-service callers internally.
-- Idempotent: unschedule first so re-running after a failed deploy
-- doesn't create a duplicate job.
-- ============================================================================

select cron.unschedule('sweep-subscription-lifecycle');

select cron.schedule(
  'sweep-subscription-lifecycle',
  '0 * * * *',
  $$select public.sweep_subscription_lifecycle()$$
);

notify pgrst, 'reload schema';

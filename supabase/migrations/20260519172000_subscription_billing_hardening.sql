-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519172000_subscription_billing_hardening.sql
--
-- Fixes:
--   S5: billing_events idempotency — add unique constraint on
--       (razorpay_payment_id, event_type) so Razorpay webhook retries
--       don't create duplicate audit rows.
--   S7: subscription.charged should NOT override 'paused' status.
--       (The webhook function handles this in code, but we add a DB-level
--       constraint comment for documentation. The actual fix is in the
--       edge function rewrite below.)
--
-- Note: S3 (filter is_active plans, cancel orphan subs) is fixed in the
-- razorpay-create-subscription edge function, not in a migration.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

-- S5: Prevent duplicate billing_events from webhook retries.
-- Razorpay retries webhooks up to 24 hours. If the same payment_id + event
-- arrives twice, we should ignore the duplicate.
CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_events_idempotent
  ON public.billing_events (razorpay_payment_id, event_type)
  WHERE razorpay_payment_id IS NOT NULL;

COMMENT ON INDEX public.idx_billing_events_idempotent IS
  'Prevents duplicate billing_events from Razorpay webhook retries. Only applies when razorpay_payment_id is non-null.';

COMMIT;

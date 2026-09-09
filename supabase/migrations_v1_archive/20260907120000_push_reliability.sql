-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260907120000_push_reliability.sql
--
-- Push-notification cross-browser reliability (2026-09-07 hardening):
--
-- 1. push_subscriptions UPDATE policy for the OWNER of the row.
--    The subscribe flow uses INSERT ... ON CONFLICT (user_id, endpoint)
--    DO UPDATE (src/lib/push.ts upsert). With no UPDATE policy, every
--    upsert that HITS an existing row (re-subscribe on the same endpoint,
--    keep-alive repair, subscription rotation re-persist) is rejected by
--    RLS — the browser keeps the subscription but the server row goes
--    stale/missing and delivery silently degrades. Self UPDATE fixes the
--    upsert path; rotation handling also DELETEs the old endpoint first,
--    which the existing self-DELETE policy already covers.
--
-- 2. Housekeeping index: find a user's subscriptions (send-push resolves
--    audience=user by user_id; keep-alive checks endpoint presence) —
--    both columns are already covered by the existing unique constraint
--    (user_id, endpoint). Only a last_used_at partial index is added for
--    stale-subscription analytics/debugging. No other changes.
-- ═══════════════════════════════════════════════════════════════════════

BEGIN;

DROP POLICY IF EXISTS "Self update push subs" ON public.push_subscriptions;
CREATE POLICY "Self update push subs" ON public.push_subscriptions
  FOR UPDATE USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

COMMENT ON POLICY "Self update push subs" ON public.push_subscriptions IS
  'Who: self. Why: subscribe uses upsert ON CONFLICT (user_id, endpoint) DO UPDATE — without an UPDATE policy every resubscribe/rotation repair on an existing row was RLS-rejected. When: auth.uid() = user_id (same scope as the insert/delete policies).';

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_last_used
  ON public.push_subscriptions (last_used_at DESC)
  WHERE last_used_at IS NOT NULL;

COMMIT;

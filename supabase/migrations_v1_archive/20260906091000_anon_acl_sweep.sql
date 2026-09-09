-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260906091000_anon_acl_sweep.sql
-- Severity: P0 — one unauthenticated request could crash the whole DB
--
-- The 2026-09-06 prod ACL audit (temp migration + _temp_diag 'fns_no_anon')
-- found ~50 public functions whose proacl has authenticated + service_role
-- entries but NO anon entry. Hosted prod runs the same crash-prone aarch64
-- Postgres 17.6 as the bundled local stack: a role with no entry in a
-- function's proacl executing it via /rest/v1/rpc/<name> SIGSEGVs the
-- cluster (full write-up in 20260905030000_function_acl_crash_safety.sql).
--
-- Each function below appeared in the live audit list and carries in-body
-- auth guards from the May hardening pass (ownership / staff-role /
-- auth.uid() checks — see the COMMENT ON FUNCTION lines in the original
-- migrations). The anon GRANT removes only the segfault path; it grants
-- nothing the guards don't already deny.
--
-- Implemented as a DO block over an explicit name list so signatures are
-- resolved from the LIVE catalog (pg_get_function_identity_arguments) —
-- a hardcoded signature list breaks on any drift. Functions whose live
-- ACL already has an anon entry are skipped.
-- ═══════════════════════════════════════════════════════════════════════

DO $$
DECLARE
  fn TEXT;
  sig TEXT;
  r RECORD;
  granted INT := 0;
  skipped INT := 0;
  fns TEXT[] := ARRAY[
    -- money / payments
    'initiate_refund_request', 'finalize_order_refund', 'get_payments_dashboard',
    'deny_refund_request',
    'mark_order_paid', 'set_payment_method',
    -- orders workflow
    'advance_order_workflow', 'cancel_order_by_staff', 'cancel_order_by_customer',
    'deny_order_cancellation', 'set_order_eta', 'start_order_timer',
    'pause_order_timer', 'resume_order_timer', 'place_order_and_update_loyalty',
    'check_order_rate_limit', 'manager_reassign_order',
    -- tables / waitlist / bookings
    'update_table_status', 'add_to_waitlist', 'promote_waitlist_booking',
    'get_waitlist_analytics', 'get_booking_analytics_dashboard',
    -- staff / shifts / cash drawer
    'clock_in', 'clock_out', 'start_break', 'end_break', 'set_staff_break',
    'get_staff_shifts', 'get_staff_performance', 'get_my_staff_stats',
    'calculate_staff_efficiency_score', 'generate_staff_invite', 'join_staff_with_code',
    'open_cash_drawer', 'close_cash_drawer', 'get_cash_drawer_summary',
    -- loyalty
    'adjust_loyalty_points', 'redeem_reward', 'approve_redemption',
    'get_customer_favorites',
    -- analytics
    'get_owner_analytics', 'refresh_cafe_analytics', 'get_live_ops_board',
    -- auth / misc
    'become_cafe_owner', 'log_security_event', 'get_site_url',
    -- KDS
    'kds_set_credentials', 'list_kds_devices'
  ];
BEGIN
  FOREACH fn IN ARRAY fns LOOP
    -- All overloads of the name (some functions have two arg-shapes live).
    FOR r IN
      SELECT p.oid, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace
        AND p.proname = fn
    LOOP
      -- Identity arguments come with NAMES ("_order_id uuid"); GRANT needs
      -- positional types only ("uuid") or the grant statement is a syntax
      -- error. Strip the leading identifier of each argument.
      sig := format('%s(%s)', fn, regexp_replace(r.args, '(\w+ )+', '', 'g'));
      IF NOT has_function_privilege('anon', format('public.%s', sig), 'EXECUTE') THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO anon', sig);
        granted := granted + 1;
      ELSE
        skipped := skipped + 1;
      END IF;
    END LOOP;
  END LOOP;
  RAISE NOTICE 'anon ACL sweep: % granted, % already had anon entries', granted, skipped;
END $$;

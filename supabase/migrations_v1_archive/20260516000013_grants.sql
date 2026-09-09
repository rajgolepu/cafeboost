-- ═══════════════════════════════════════════════════════
-- Domain: 00000000000099_grants
-- Generated: concatenated from domain files
-- ═══════════════════════════════════════════════════════

BEGIN;

-- ─────────────────────────────────────────────
-- Source: 01_privilege_manifest.sql
-- ─────────────────────────────────────────────
-- ═══════════════════════════════════════════════════════
-- Migration: 00000000000099_01_privilege_manifest.sql
-- Domain: grants
-- Depends on: All prior migrations
-- Rollback: NO
-- Description: Authoritative, idempotent privilege manifest
-- Author: Gemini CLI
-- Date: 2026-05-16
-- Reviewed by: PENDING
-- ═══════════════════════════════════════════════════════


-- ─────────────────────────────────────────────
-- STEP 1: Blanket revoke from all non-superuser roles
-- ─────────────────────────────────────────────
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────
-- STEP 2: TRIGGER-ONLY functions (no grants)
-- These run as function owner, never called via REST API
-- ─────────────────────────────────────────────
-- public.set_updated_at()
-- public.generate_invoice_number()
-- public.handle_new_user()
-- public.handle_user_claimed()
-- public.notify_owner_new_order()
-- public.notify_owner_new_booking()
-- public.notify_owner_reward_redeemed()

-- ─────────────────────────────────────────────
-- STEP 3: anon-accessible functions
-- Only safe functions intended for public or internal unauthenticated endpoints
-- ─────────────────────────────────────────────
GRANT EXECUTE ON FUNCTION public.check_slot_availability(UUID, DATE, TEXT) TO anon;
-- Why: Public booking widget requires this. (SECURITY INVOKER)

GRANT EXECUTE ON FUNCTION public.get_available_tables(UUID, INTEGER, DATE, TIME WITHOUT TIME ZONE) TO anon;
-- Why: Public booking widget requires this. (SECURITY INVOKER)

GRANT EXECUTE ON FUNCTION public.kds_pair_device(TEXT, TEXT, TEXT, TEXT, TEXT) TO anon;
-- Why: Physical KDS devices pair before having any auth token. Internal device auth check exists.

GRANT EXECUTE ON FUNCTION public.kds_get_orders(TEXT) TO anon;
-- Why: KDS device polling endpoints use the device_token parameter for auth, bypassing Supabase user auth.

GRANT EXECUTE ON FUNCTION public.kds_act_on_order(TEXT, UUID, TEXT, INTEGER) TO anon;
-- Why: KDS device interaction endpoints use the device_token parameter for auth.

-- merge_guest_into_user: NOT granted to anon (security fix 2026-05-17)
-- The trigger handle_user_claimed (SECURITY DEFINER) calls it internally.
-- Direct anon access was a security risk since it modifies orders/loyalty.
-- GRANT EXECUTE ON FUNCTION public.merge_guest_into_user(UUID, TEXT, TEXT) TO anon;

-- ─────────────────────────────────────────────
-- STEP 4: Helper functions (RLS Context)
-- Must be granted to anon AND authenticated for RLS to evaluate correctly
-- ─────────────────────────────────────────────
GRANT EXECUTE ON FUNCTION public.has_role(UUID, public.app_role) TO anon, authenticated;
-- Why: Base RLS predicate used across domains.

GRANT EXECUTE ON FUNCTION public.is_cafe_owner(UUID, UUID) TO anon, authenticated;
-- Why: Tenant isolation predicate used across domains.

GRANT EXECUTE ON FUNCTION public.owns_order(UUID, UUID) TO anon, authenticated;
-- Why: Evaluates if user owns an order, required for order_items RLS.

GRANT EXECUTE ON FUNCTION public.is_active_cafe_staff(UUID, UUID) TO anon, authenticated;
-- Why: Staff boundary check.

GRANT EXECUTE ON FUNCTION public.has_cafe_staff_role(UUID, UUID, public.app_role) TO anon, authenticated;
-- Why: Staff role specific boundary check.

GRANT EXECUTE ON FUNCTION public.is_on_shift(UUID, UUID) TO anon, authenticated;
-- Why: Operational check for RLS.

GRANT EXECUTE ON FUNCTION public.role_on_shift_count(UUID, public.app_role) TO anon, authenticated;
-- Why: Operational check for RLS.

GRANT EXECUTE ON FUNCTION public.can_user_act_on(UUID, UUID, TEXT) TO anon, authenticated;
-- Why: Permission evaluation check in RLS.

-- GRANT EXECUTE ON FUNCTION public.can_work_order_status(UUID, UUID, public.order_status) TO anon, authenticated;
-- NOTE: can_work_order_status is not yet defined in domain files; commented out to avoid SQLSTATE 42883.

-- ─────────────────────────────────────────────
-- STEP 5: authenticated-only functions
-- Core business logic RPCs
-- ─────────────────────────────────────────────
GRANT EXECUTE ON FUNCTION public.add_to_waitlist(UUID, UUID, TEXT, TEXT, DATE, TEXT, INTEGER, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_loyalty_points(UUID, UUID, INTEGER, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.advance_order_workflow(UUID, public.order_status) TO authenticated;
GRANT EXECUTE ON FUNCTION public.apply_referral_code(TEXT, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_redemption(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order_by_customer(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order_by_staff(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.check_order_rate_limit(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clock_in() TO authenticated;
GRANT EXECUTE ON FUNCTION public.clock_out(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.close_cash_drawer(UUID, NUMERIC, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_referral(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_booking_atomic(UUID, UUID, TEXT, TEXT, DATE, TEXT, INTEGER, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deny_order_cancellation(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deny_refund_request(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.end_break() TO authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_order_refund(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_referral_code(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_table_qr_code(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_booking_analytics_dashboard(UUID, INTEGER) TO authenticated;
-- GRANT EXECUTE ON FUNCTION public.get_cafe_feedback_analytics(UUID, INTEGER) TO authenticated;
-- NOTE: get_cafe_feedback_analytics is not yet defined in domain files; commented out to avoid SQLSTATE 42883.
GRANT EXECUTE ON FUNCTION public.get_cash_drawer_summary(UUID, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_customer_favorites(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_live_ops_board(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_staff_stats(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_referral_code(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_order_timer_status(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_owner_analytics(UUID, DATE, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_payments_dashboard(UUID, DATE, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_site_url() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_staff_leaderboard(UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_staff_performance(UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_staff_shifts(UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_waitlist_analytics(UUID, DATE, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.initiate_refund_request(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_staff_with_code(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kds_set_credentials(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.log_security_event(TEXT, JSONB, INET, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.manager_reassign_order(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_order_paid(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.open_cash_drawer(UUID, NUMERIC, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pause_order_timer(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.place_order_and_update_loyalty(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.promote_waitlist_booking(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment_capture(UUID, TEXT, TEXT, TEXT, TEXT, BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment_refund(UUID, TEXT, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_staff_performance_snapshot(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_reward(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_cafe_analytics() TO authenticated;
GRANT EXECUTE ON FUNCTION public.resume_order_timer(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_booking_reminder(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_order_eta(UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_payment_method(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_staff_break(BOOLEAN) TO authenticated;
-- simulate_payment removed (testing payments dropped)
-- GRANT EXECUTE ON FUNCTION public.simulate_payment(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_break() TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_order_timer(UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_table_status(UUID, public.table_status, UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_staff_efficiency_score(INTEGER, NUMERIC, NUMERIC) TO authenticated;


COMMIT;

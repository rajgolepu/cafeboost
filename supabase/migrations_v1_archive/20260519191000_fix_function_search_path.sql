-- ═══════════════════════════════════════════════════════════════════════
-- Migration: 20260519191000_fix_function_search_path.sql
--
-- Fixes function_search_path_mutable advisor warnings by pinning
-- search_path on all flagged functions.
-- ═══════════════════════════════════════════════════════════════════════

DO $$
DECLARE
  sigs TEXT[] := ARRAY[
    'public.adjust_loyalty_points(uuid, uuid, integer, text)',
    'public.check_rate_limit(text, integer, integer)',
    'public.cleanup_old_analytics_data()',
    'public.debug_owner_analytics(uuid)',
    'public.get_cafe_feedback_analytics(uuid, integer)',
    'public.get_customer_favorites(uuid, uuid)',
    'public.get_order_timer_status(uuid)',
    'public.pause_order_timer(uuid)',
    'public.refresh_cafe_analytics()',
    'public.refresh_cafe_daily_metrics()',
    'public.resume_order_timer(uuid)',
    'public.set_payment_method(uuid, text)',
    'public.set_updated_at()',
    'public.start_order_timer(uuid, integer)',
    'public.subscription_plans_price_change()',
    'public.update_updated_at_column()',
    'public.touch_updated_at()',
    'public.handle_new_user()',
    'public.handle_user_claimed()',
    'public.notify_owner_new_order()',
    'public.notify_owner_new_booking()',
    'public.notify_owner_reward_redeemed()',
    'public.push_notify_new_order()',
    'public.push_notify_order_ready()',
    'public.push_notify_new_booking()'
  ];
  sig TEXT;
BEGIN
  FOREACH sig IN ARRAY sigs LOOP
    BEGIN
      EXECUTE format('ALTER FUNCTION %s SET search_path = public, extensions', sig);
    EXCEPTION WHEN undefined_function THEN NULL;
              WHEN OTHERS THEN RAISE NOTICE 'skip %: %', sig, SQLERRM;
    END;
  END LOOP;
END $$;

-- Security fix: remove owner_user_id from public cafes_safe view
-- Issue: cafes_safe was exposing owner_user_id (auth.users FK) to anon role,
-- enabling enumeration of cafe owners. The view name suggests it should be
-- safe for public read, but it leaked the owner mapping.
-- Fix: recreate view without owner_user_id. All app callers select specific
-- columns, never owner_user_id, so this is a safe drop.
-- Postgres limitation: cannot ALTER VIEW DROP COLUMN, so we must DROP+CREATE.
-- To apply: supabase db push OR run each statement individually:
--   DROP VIEW public.cafes_safe;
--   <CREATE VIEW...>
--   GRANT SELECT ON public.cafes_safe TO anon;

DROP VIEW public.cafes_safe;

CREATE VIEW public.cafes_safe AS
SELECT
  id, slug, name, email, phone, address, city, state, country,
  logo_url, banner_url, description, currency, timezone,
  opening_hours, seating_capacity, slot_capacity, tax_rate,
  points_per_currency, accept_online_orders, accept_reservations,
  table_ordering_enabled, loyalty_enabled, sound_alerts_enabled,
  onboarding_completed, created_at, updated_at,
  razorpay_mode, kds_pairing_code_set_at,
  stuck_unaccepted_minutes, stuck_kitchen_minutes, stuck_ready_minutes,
  eta_presets, gstin, razorpay_key_id, table_management_enabled,
  cash_drawer_enabled, operational_alerts_enabled, order_modification_window_minutes,
  feedback_enabled, referral_reward_points, auto_response_feedback,
  feedback_thank_you_message, analytics_enabled, export_enabled,
  realtime_metrics_enabled, data_retention_days, table_qr_codes_enabled,
  split_bill_enabled, order_timer_enabled, staff_metrics_enabled,
  staff_runner_enabled, kds_enabled
FROM public.cafes;

GRANT SELECT ON public.cafes_safe TO anon;
GRANT SELECT ON public.cafes_safe TO authenticated;

COMMENT ON VIEW public.cafes_safe IS 'Public-safe cafe view. Excludes owner_user_id, razorpay_key_secret, and kds_pin_hash. Used for menu/Discover pages and any anon-readable cafe data.';

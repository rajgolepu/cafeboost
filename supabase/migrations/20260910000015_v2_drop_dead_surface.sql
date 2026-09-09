-- ============================================================================
-- Backend v2 — Migration 15 (2026-09-10): dead-surface drop (bloat cleanup)
-- ============================================================================
-- v2 was built contract-first, which left a few surfaces that nothing uses:
-- verified with grep across src/, supabase/functions/, and every migration
-- (excluding the defining ones) before dropping. Evidence per item:
--
--  * get_booking_analytics_dashboard / get_waitlist_analytics — migration 07
--    itself admits "Currently unused by pages, kept for the Bookings analytics
--    tab's future use". Re-add from git history when that tab ships.
--  * customer_feedback table — zero reads/writes in src/ (the only "feedback"
--    hit in src is a CSS comment in Book.tsx); no RPC writes it; nothing
--    reads it. Bookings do not need a feedback loop to launch.
--  * cafes.feedback_enabled / auto_response_feedback / feedback_thank_you_
--    message — zero src refs, zero SQL refs; belonged to the dead feedback
--    feature.
--  * cafes.split_bill_enabled — split bills were dropped in v2 (decision
--    log); the flag is vestigial.
--  * cafes.referral_reward_points — referrals were dropped in v2; the flag
--    is vestigial.
--  * cafes.analytics_enabled / export_enabled / realtime_metrics_enabled /
--    data_retention_days / order_timer_enabled / staff_metrics_enabled /
--    table_qr_codes_enabled / operational_alerts_enabled /
--    order_modification_window_minutes — zero src refs, zero SQL refs.
--    These were "settings that govern nothing" — analytics always run per
--    owner request (the owner IS the data principal), export is a legal
--    right not a feature flag, and the operational timers/QR/staff-metrics
--    features have no conditional logic keyed on them. If a real toggle is
--    needed later it comes back WITH its consuming feature.
--  * cafes.logo_url / banner_url / seating_capacity — zero src refs
--    (including cafes_safe consumers, which select explicit columns), zero
--    SQL refs. Branding goes through the slug/name today; capacity is
--    slot_capacity (used by bookingService).
--
-- NOT dropped (checked, keep): quiet_hours (read by get_available_slots_
-- for_cafe in migration 07), eta_presets, no_show_* / avg_visit_minutes /
-- booking_duration_minutes (Book.tsx), table_management_enabled (Tables
-- page), cash_drawer_enabled (Payments page), kds_enabled (Settings),
-- stuck_*_minutes (live ops board), sound_alerts_enabled (staff cafe hook),
-- send-email edge function (ready-to-wire Resend sender for transactional
-- email — roadmap item), security_audit_log + log_security_event (consent
-- audit + payment-account audit write here from migration 14).
-- ============================================================================

-- ─── Unused analytics RPCs ────────────────────────────────────────────────

drop function if exists public.get_booking_analytics_dashboard(uuid, integer);
drop function if exists public.get_waitlist_analytics(uuid, date, date);

-- ─── Dead feedback feature ────────────────────────────────────────────────

-- cafes_safe (from migration 14) projects the columns being dropped. A view
-- cannot be replaced while its column set is being dropped underneath it,
-- so DROP it (cascade) and recreate after the column drops below. The
-- cascade takes menu_items' anon-read policy with it (it's anchored on
-- cafes_safe) — recreate both here so this migration is self-contained.
drop view if exists public.cafes_safe cascade;

drop table if exists public.customer_feedback;

alter table public.cafes
  drop column if exists feedback_enabled,
  drop column if exists auto_response_feedback,
  drop column if exists feedback_thank_you_message;

-- ─── Vestigial flags (features dropped in v2 or never wired) ──────────────

alter table public.cafes
  drop column if exists split_bill_enabled,
  drop column if exists referral_reward_points,
  drop column if exists analytics_enabled,
  drop column if exists export_enabled,
  drop column if exists realtime_metrics_enabled,
  drop column if exists data_retention_days,
  drop column if exists order_timer_enabled,
  drop column if exists staff_metrics_enabled,
  drop column if exists table_qr_codes_enabled,
  drop column if exists operational_alerts_enabled,
  drop column if exists order_modification_window_minutes;

-- ─── Unused branding/capacity columns ──────────────────────────────────────

alter table public.cafes
  drop column if exists logo_url,
  drop column if exists banner_url,
  drop column if exists seating_capacity;

-- ─── Rebuild cafes_safe + the menu_items policy the cascade took ──────────

create or replace view public.cafes_safe as
select
  id, slug, name, email, phone, address, city, state, country,
  description, currency, timezone, opening_hours,
  slot_capacity, tax_rate, points_per_currency, accept_online_orders,
  accept_reservations, table_ordering_enabled, loyalty_enabled,
  sound_alerts_enabled, onboarding_completed, created_at, updated_at,
  razorpay_mode, kds_pairing_code_set_at, stuck_unaccepted_minutes,
  stuck_kitchen_minutes, stuck_ready_minutes, eta_presets, gstin,
  table_management_enabled, cash_drawer_enabled,
  booking_duration_minutes, no_show_grace_count, no_show_fee_inr,
  avg_visit_minutes, online_payments_enabled
from public.cafes;

comment on view public.cafes_safe is
  'Public-safe cafe projection. Excludes owner_user_id, kds_pin_hash, kds_pairing_code. Used by menu/Discover/booking pages and all anon-readable cafe data. online_payments_enabled is set by the payment-account trigger, never by hand.';

-- menu_items anon read for ONBOARDED cafes only (anchored on cafes_safe —
-- DR-001: never anchor on cafes here, it either leaks secrets or hides
-- menus). Dropped by the cafes_safe cascade above; identical to migration 05.
create policy "Public read menu" on public.menu_items
  for select using (
    exists (
      select 1 from public.cafes_safe cs
      where cs.id = menu_items.cafe_id and cs.onboarding_completed = true
    )
  );
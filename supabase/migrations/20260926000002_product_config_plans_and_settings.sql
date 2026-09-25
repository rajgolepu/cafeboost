-- ============================================================================
-- Migration 27: product configuration — subscription plans + platform settings
-- ============================================================================
-- These rows used to exist only in supabase/seed.sql, which never runs on
-- remote databases. A clean production rebuild therefore had NO plans (the
-- Billing page rendered zero cards — nobody could subscribe) and no
-- platform_settings. Pricing and platform knobs are product configuration,
-- not demo data, so they live in a migration.
--
-- Codes starter/growth/roastery are referenced by name in src/pages/Landing.tsx
-- and src/pages/admin/Settings.tsx — do not rename.
-- ============================================================================

insert into public.subscription_plans (code, name, description, price_monthly_inr, price_yearly_inr, features, max_locations, max_customers, is_active, display_order)
values
  ('starter',  'Starter',  'For new cafes finding their regulars.', 999, 9990,
    '["Up to 500 customers","Loyalty rewards","Basic bookings","Email support"]'::jsonb, 1, 500, true, 1),
  ('growth',   'Growth',   'Most popular for busy neighborhood spots.', 2499, 24990,
    '["Unlimited customers","QR ordering","SMS marketing","Advanced analytics","Priority support"]'::jsonb, 1, NULL, true, 2),
  ('roastery', 'Roastery', 'For multi-location cafes & roasters.', 4999, 49990,
    '["Up to 5 locations","Custom branding","API access","Dedicated manager"]'::jsonb, 5, NULL, true, 3)
on conflict (code) do nothing;

insert into public.platform_settings (key, value, description) values
  ('trial_days',          '{"days": 14}'::jsonb, 'Free trial length on signup'),
  ('past_due_grace_days', '{"days": 7}'::jsonb,  'Days a past_due cafe can keep accepting orders'),
  ('support_email',       '"hello@cafeboost.app"'::jsonb, 'Customer-facing support email'),
  ('platform_currency',   '"INR"'::jsonb,        'Pricing currency (subscriptions)'),
  ('default_plan_code',   '"growth"'::jsonb,    'Plan to recommend in upgrade flows')
on conflict (key) do nothing;

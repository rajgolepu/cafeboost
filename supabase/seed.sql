-- ═══════════════════════════════════════════════════════════════════════
-- CafeBoost v2 local-dev seed (applied by `supabase db reset`)
--
-- Demo cafe the marketing landing links to ("See it live" →
-- /cafe/brew-and-bite), a sign-in-able demo owner, a super_admin for the
-- /admin dashboards, and the subscription plans + platform settings the
-- landing pricing and billing flows read live.
--
-- Demo sign-ins (local dev only):
--   owner:       demo@cafeboost.test / demo1234
--   super_admin: admin@cafeboost.test / admin1234
--
-- Idempotent: auth.users/plans/settings use ON CONFLICT on their unique
-- keys; menu/rewards rows have no unique constraint, so they carry
-- WHERE NOT EXISTS guards instead.
--
-- gotrue heap LAW: rows inserted directly into auth.users need
--   aud/role='authenticated', the local instance_id, an auth.identities row,
--   and EMPTY (not NULL) token columns — NULLs crash gotrue's row scanner
--   with "converting NULL to string is unsupported" on every sign-in.
-- The bcrypt hashes are fixed salts of the documented passwords (both
-- verified with pgcrypto `crypt()` against the stored hash below).
--
-- Order matters: plans/settings BEFORE the cafe — the cafe-insert trigger
-- reads trial_days from platform_settings when creating the trial row.
-- ═══════════════════════════════════════════════════════════════════════

-- ─── 1. Demo owner ────────────────────────────────────────────────────────
-- on_auth_user_created → handle_new_user creates the profile + 'customer'
-- role; the 'owner' grant below is the authoritative act and
-- sync_profile_role_cache keeps profiles.role in lockstep.
INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at,
  aud, role, instance_id,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  email_change_token_current, reauthentication_token,
  created_at, updated_at)
VALUES (
  '00000000-0000-4000-8000-0000000000c0'::uuid,
  'demo@cafeboost.test',
  '$2b$10$kMGBZEoXY8Rhcz3yySZL4OvcCG5MbGSm5EkKx9vwX860iSaz/iys2',
  now(),
  'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000'::uuid,
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"full_name":"Demo Owner"}'::jsonb,
  '', '', '', '',
  '', '',
  now(), now()
) ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.identities (
  id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-0000000000c0'::uuid,
  '00000000-0000-4000-8000-0000000000c0'::uuid,
  'demo@cafeboost.test',
  '{"sub":"00000000-0000-4000-8000-0000000000c0","email":"demo@cafeboost.test","email_verified":true}'::jsonb,
  'email',
  now(), now(), now()
) ON CONFLICT DO NOTHING;

INSERT INTO public.user_roles (user_id, role)
VALUES ('00000000-0000-4000-8000-0000000000c0'::uuid, 'owner')
ON CONFLICT (user_id, role) DO NOTHING;

-- ─── 2. Demo super_admin (for /admin dashboards) ──────────────────────────
INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at,
  aud, role, instance_id,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  email_change_token_current, reauthentication_token,
  created_at, updated_at)
VALUES (
  '00000000-0000-4000-8000-0000000000ad'::uuid,
  'admin@cafeboost.test',
  '$2a$10$7PyWifv5SHsfF9lK225NBObaBUXVfAlzFZUZql7Gm/ShfBweSPs9O',
  now(),
  'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000'::uuid,
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"full_name":"Platform Admin"}'::jsonb,
  '', '', '', '',
  '', '',
  now(), now()
) ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.identities (
  id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-0000000000ad'::uuid,
  '00000000-0000-4000-8000-0000000000ad'::uuid,
  'admin@cafeboost.test',
  '{"sub":"00000000-0000-4000-8000-0000000000ad","email":"admin@cafeboost.test","email_verified":true}'::jsonb,
  'email',
  now(), now(), now()
) ON CONFLICT DO NOTHING;

INSERT INTO public.user_roles (user_id, role)
VALUES ('00000000-0000-4000-8000-0000000000ad'::uuid, 'super_admin')
ON CONFLICT (user_id, role) DO NOTHING;

-- Account isolation (matches migration 20260926000009): handle_new_user
-- defaults everyone to 'customer'; the demo owner/admin must not ALSO be
-- customers or the landing 'Coffee lovers' count includes them.
DELETE FROM public.user_roles ur
WHERE ur.role = 'customer'
  AND EXISTS (SELECT 1 FROM public.user_roles o
              WHERE o.user_id = ur.user_id AND o.role IN ('owner', 'super_admin'));

-- ─── 3. Subscription plans (landing pricing + Billing read these live) ────
-- Codes starter/growth/roastery are referenced by name in
-- src/pages/Landing.tsx and src/pages/admin/Settings.tsx — do not rename.
INSERT INTO public.subscription_plans (code, name, description, price_monthly_inr, price_yearly_inr, features, max_locations, max_customers, is_active, display_order)
VALUES
  ('starter',  'Starter',  'For new cafes finding their regulars.', 999, 9990,
    '["Up to 500 customers","Loyalty rewards","Basic bookings","Email support"]'::jsonb, 1, 500, true, 1),
  ('growth',   'Growth',   'Most popular for busy neighborhood spots.', 2499, 24990,
    '["Unlimited customers","QR ordering","SMS marketing","Advanced analytics","Priority support"]'::jsonb, 1, NULL, true, 2),
  ('roastery', 'Roastery', 'For multi-location cafes & roasters.', 4999, 49990,
    '["Up to 5 locations","Custom branding","API access","Dedicated manager"]'::jsonb, 5, NULL, true, 3)
ON CONFLICT (code) DO NOTHING;

-- ─── 4. Platform settings (BEFORE the cafe — trial trigger reads these) ──
INSERT INTO public.platform_settings (key, value, description) VALUES
  ('trial_days',          '{"days": 14}'::jsonb, 'Free trial length on signup'),
  ('past_due_grace_days', '{"days": 7}'::jsonb,  'Days a past_due cafe can keep accepting orders'),
  ('support_email',       '"hello@cafeboost.app"'::jsonb, 'Customer-facing support email'),
  ('platform_currency',   '"INR"'::jsonb,        'Pricing currency (subscriptions)'),
  ('default_plan_code',   '"growth"'::jsonb,    'Plan to recommend in upgrade flows')
ON CONFLICT (key) DO NOTHING;

-- ─── 5. The demo cafe ─────────────────────────────────────────────────────
-- trg_seed_default_tables creates T1–T4; trg_cafe_create_subscription
-- creates the 14-day trial row (get_my_subscription reads it on login).
INSERT INTO public.cafes (
  name, slug, owner_user_id, city, description,
  onboarding_completed, accept_online_orders, accept_reservations,
  table_ordering_enabled, loyalty_enabled,
  tax_rate, booking_duration_minutes, opening_hours, timezone
) VALUES (
  'Brew & Bite', 'brew-and-bite',
  '00000000-0000-4000-8000-0000000000c0'::uuid,
  'Mumbai',
  'Cozy specialty coffee house in Mumbai. Single-origin espresso, fresh bakes, and a sunny corner seat with your name on it.',
  true, true, true, true, true,
  5, 90,
  '{
    "mon": {"open": "09:00", "close": "21:00"},
    "tue": {"open": "09:00", "close": "21:00"},
    "wed": {"open": "09:00", "close": "21:00"},
    "thu": {"open": "09:00", "close": "21:00"},
    "fri": {"open": "09:00", "close": "22:30"},
    "sat": {"open": "09:00", "close": "22:30"},
    "sun": {"open": "10:00", "close": "20:00"}
  }'::jsonb,
  'Asia/Kolkata'
) ON CONFLICT (slug) DO NOTHING;

-- ─── 6. Menu ──────────────────────────────────────────────────────────────
-- No unique constraint on menu_items — guard with NOT EXISTS by name so
-- re-running the seed never duplicates items.
WITH c AS (SELECT id FROM public.cafes WHERE slug = 'brew-and-bite')
INSERT INTO public.menu_items (cafe_id, category, name, description, price, available, tags)
SELECT c.id, v.category, v.name, v.description, v.price, true, ARRAY[v.tag]
FROM c,
  (VALUES
    ('Coffee',   'Cappuccino',         'Classic double-shot with velvety microfoam.',            180.00, 'seed-cappuccino'),
    ('Coffee',   'Cold Brew',          '18-hour slow steeped, served over ice.',                 200.00, 'seed-coldbrew'),
    ('Coffee',   'Iced Latte',         'Oat milk, double shot, gently sweetened.',               220.00, 'seed-icedlatte'),
    ('Bakery',   'Almond Croissant',   'Flaky, buttery, generously filled.',                     240.00, 'seed-almondcroissant'),
    ('Bakery',   'Banana Bread',       'Toasted, with a salted butter pat.',                    160.00, 'seed-bananabread'),
    ('Food',     'Grilled Sandwich',   'Three-cheese sourdough, pressed crisp.',                260.00, 'seed-sandwich'),
    ('Dessert',  'Dark Chocolate Cake','70% Valrhona, flourless, dense and fudgy.',              280.00, 'seed-choccake')
  ) AS v(category, name, description, price, tag)
WHERE NOT EXISTS (
  SELECT 1 FROM public.menu_items m
  WHERE m.cafe_id = c.id AND m.name = v.name
);

-- ─── 7. Loyalty rewards (Rewards page needs active rewards) ──────────────
WITH c AS (SELECT id FROM public.cafes WHERE slug = 'brew-and-bite')
INSERT INTO public.loyalty_rewards (cafe_id, title, description, required_points, active)
SELECT c.id, v.title, v.description, v.points, true
FROM c,
  (VALUES
    ('Free Cappuccino',    'Any classic cappuccino, on the house.',        200),
    ('Free Croissant',     'A freshly baked almond croissant.',            250),
    ('Free Cold Brew',     '18-hour steeped cold brew, gratis.',           220),
    ('₹100 Off Your Bill', 'A hundred rupees off any order over ₹500.',    500)
  ) AS v(title, description, points)
WHERE NOT EXISTS (
  SELECT 1 FROM public.loyalty_rewards r
  WHERE r.cafe_id = c.id AND r.title = v.title
);

-- ─── 8. Policy documents (consent system, migration 14) ──────────────────
-- Version 1 of both policies, effective 2026-09-10. The signup checkbox
-- records acceptance of these versions into user_consents via record_consent.
-- requires_reacceptance=true on a FUTURE version forces re-acceptance;
-- version 1 has nobody to force (it's the baseline).
INSERT INTO public.policy_documents (policy_type, version, title, effective_date, requires_reacceptance)
VALUES
  ('terms',  1, 'CafeBoost Terms of Use',          '2026-09-10', false),
  ('privacy', 1, 'CafeBoost Privacy Policy',       '2026-09-10', false)
ON CONFLICT (policy_type, version) DO NOTHING;

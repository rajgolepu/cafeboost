-- ═══════════════════════════════════════════════════════════════════════
-- CafeBoost local-dev seed (applied by `supabase db reset`)
--
-- Creates the demo cafe the marketing landing links to ("See it live" →
-- /cafe/brew-and-bite) plus a sign-in-able demo owner. Idempotent: every
-- insert uses ON CONFLICT DO NOTHING so re-running (or resetting onto a
-- partially-seeded DB) is safe.
--
-- Demo owner sign-in (local dev only):
--   email:    demo@cafeboost.test
--   password: demo1234
-- ═══════════════════════════════════════════════════════════════════════

-- 1. Demo owner (auth + profile + roles). The handle_new_user trigger
--    creates the profile + 'customer' role on insert; we add 'owner'.
--
--    gotrue heap fields matter: rows inserted directly into auth.users need
--    aud/role='authenticated', the local instance_id, an auth.identities row,
--    and EMPTY (not NULL) token columns — NULLs crash gotrue's row scanner
--    with "converting NULL to string is unsupported" on every sign-in.
--    The bcrypt hash is a fixed $2b$10$ hash of the documented demo password
--    (same one the live dev DB uses; gotrue verifies $2b$ directly).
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

-- gotrue requires a matching auth.identities row for email sign-in.
-- Convention copied from gotrue's own writes: provider_id = the email,
-- unique per (provider_id, provider).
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

-- Belt-and-braces in case the trigger misses a column the UI expects.
-- role='owner' keeps profiles.role consistent with user_roles below (the
-- handle_new_user trigger defaults profiles.role to 'customer', and
-- owner-gated UI reading profiles.role would hide owner features).
INSERT INTO public.profiles (user_id, role, full_name, email)
VALUES ('00000000-0000-4000-8000-0000000000c0'::uuid, 'owner', 'Demo Owner', 'demo@cafeboost.test')
ON CONFLICT (user_id) DO UPDATE SET role = 'owner';

INSERT INTO public.user_roles (user_id, role)
VALUES ('00000000-0000-4000-8000-0000000000c0'::uuid, 'owner')
ON CONFLICT DO NOTHING;

-- 2. The demo cafe. The B1 trigger auto-seeds tables T1–T4 and the
--    subscription trigger creates the 14-day trial row.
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

-- 3. Menu. Cafe id resolved by slug so this is idempotent regardless of the
--    generated uuid. Fixed item codes come from the `tags` column so we can
--    upsert deterministically.
WITH c AS (SELECT id FROM public.cafes WHERE slug = 'brew-and-bite')
INSERT INTO public.menu_items (cafe_id, category, name, description, price, available, tags)
SELECT c.id, v.category, v.name, v.description, v.price, true, ARRAY[v.tag]
FROM c,
  (VALUES
    ('Coffee',   'Cappuccino',        'Classic double-shot with velvety microfoam.',                 180.00, 'seed-cappuccino'),
    ('Coffee',   'Cold Brew',         '18-hour slow steeped, served over ice.',                      200.00, 'seed-coldbrew'),
    ('Coffee',   'Iced Latte',        'Oat milk, double shot, gently sweetened.',                    220.00, 'seed-icedlatte'),
    ('Bakery',   'Almond Croissant',  'Flaky, buttery, generously filled.',                         240.00, 'seed-almondcroissant'),
    ('Bakery',   'Banana Bread',      'Toasted, with a salted butter pat.',                          160.00, 'seed-bananabread'),
    ('Food',     'Grilled Sandwich', 'Three-cheese sourdough, pressed crisp.',                      260.00, 'seed-sandwich'),
    ('Dessert',  'Dark Chocolate Cake','70% Valrhona, flourless, dense and fudgy.',                  280.00, 'seed-choccake')
  ) AS v(category, name, description, price, tag)
ON CONFLICT DO NOTHING;
